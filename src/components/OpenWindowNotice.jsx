import { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import "./OpenWindowNotice.css";

const OPEN_WINDOW = ':is(.app-dialog, .ug-modal)[role="dialog"][aria-modal="true"]';
const HOST = "open-window-notice";

// The window in front, unless it already says these words: another notice of
// this kind, or a line of its own as in Catch up.
function frontWindow(host) {
  const front = [...document.querySelectorAll(OPEN_WINDOW)].reverse().find((surface) => !surface.closest("[inert]"));
  if (!front || (front.contains(host) && host.contains(document.activeElement))) return front ?? null;
  const words = host.querySelector("p")?.textContent;
  const said = [...front.querySelectorAll(`p, .${HOST}`)].some((node) => !host.contains(node)
    && (node.classList.contains(HOST) || (words && node.textContent === words)));
  return said ? null : front;
}

// A page's own notice that must also be seen and reached while a window is
// open. The page behind a window is shaded and inert, so the notice stands at
// the foot of the window until it closes, and then on the page where it was
// written. `message` is read out once: a fresh failure mounts it anew, and a
// move between the page and a window takes its alert role off first.
export function OpenWindowNotice({ className, message = null, children }) {
  const originRef = useRef(null);
  const cameFrom = useRef(null);
  const [host] = useState(() => {
    const node = document.createElement("div");
    node.className = HOST;
    return node;
  });

  useLayoutEffect(() => {
    const origin = originRef.current;
    function place() {
      const front = frontWindow(host);
      const target = front ?? origin;
      if (host.parentElement === target) return;
      if (host.dataset.placed) host.querySelector('[role="alert"]')?.removeAttribute("role");
      host.dataset.placed = "true";
      target.append(host);
      // The window gave up some height: keep the field being typed in in view.
      const active = document.activeElement;
      if (front?.contains(active) && !host.contains(active)) active.scrollIntoView?.({ block: "nearest" });
    }
    place();
    const observer = new MutationObserver(place);
    observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["inert"] });
    return () => {
      observer.disconnect();
      const held = host.contains(document.activeElement);
      const front = host.closest(OPEN_WINDOW);
      host.remove();
      if (!held) return;
      // Try again worked and took its own button away.
      const back = cameFrom.current?.isConnected && !cameFrom.current.closest("[inert]") ? cameFrom.current
        : front?.querySelector("button:not([disabled])") ?? document.getElementById("main-content");
      back?.focus({ preventScroll: true });
    };
  }, [host]);

  return <div ref={originRef} className="open-window-notice-origin">{createPortal(
    <div className={className} onFocus={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) cameFrom.current = event.relatedTarget; }}>
      {message ? <p role="alert">{message}</p> : null}
      {children}
    </div>, host)}</div>;
}
