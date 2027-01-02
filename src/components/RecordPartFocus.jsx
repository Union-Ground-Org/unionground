import { useEffect } from "react";
import { useLang } from "../lib/LanguageContext.jsx";
import "../lib/i18n/features/chapterBudgetStrings.js";

const SETTLE_MS = 8000;
// Each part is a section its own panel names.
const PART_TITLES = { roles: "access.title", budget: "budget.title" };

// Opens The record at one of its parts (/m/organize/record?part=budget): the
// menu and search lead there, and the part stands below ten sets of minutes.
// The panels above load after it and push it down, so it is brought back into
// view until the page has settled, the reader moves (a screen reader moves the
// focus without a key or a touch), or time is up. `request` counts the presses
// of its menu row, so a second press brings the reader back to it. A part
// this reader may not open is never drawn; the page then stays at its top.
export function RecordPartFocus({ part, request = 0 }) {
  const { t } = useLang();
  useEffect(() => {
    if (!Object.hasOwn(PART_TITLES, part ?? "") || typeof document === "undefined") return undefined;
    let focused = null;
    const find = () => [...document.querySelectorAll("section[aria-label]")]
      .find((section) => section.getAttribute("aria-label") === t(PART_TITLES[part]))?.querySelector("h2, h3");
    const bring = () => {
      const heading = find();
      if (!heading) return;
      heading.scrollIntoView?.({ block: "start", behavior: "auto" });
      if (focused) return;
      focused = heading;
      heading.setAttribute("tabindex", "-1");
      heading.focus({ preventScroll: true });
    };
    const observer = new MutationObserver(bring);
    const moved = (event) => { if (focused && event.target !== focused) stop(); };
    const stop = () => {
      observer.disconnect();
      clearTimeout(start);
      document.removeEventListener("focusin", moved);
      clearTimeout(timer);
      for (const name of ["wheel", "touchstart", "keydown", "pointerdown"]) window.removeEventListener(name, stop);
    };
    const timer = setTimeout(stop, SETTLE_MS);
    for (const name of ["wheel", "touchstart", "keydown", "pointerdown"]) window.addEventListener(name, stop, { passive: true });
    observer.observe(document.body, { childList: true, subtree: true });
    document.addEventListener("focusin", moved);
    // After the page has moved focus to its own title, which it does last.
    const start = setTimeout(bring, 0);
    return stop;
  }, [part, request, t]);
  return null;
}
