import { useLayoutEffect, useRef } from "react";
import { SiteFooter } from "./SiteFooter.jsx";
import { SiteHeader } from "./SiteHeader.jsx";
import "./siteChrome.css";

// The site header and short footer of a single-card page, in a
// chunk of their own so the entry the member shell boots from stays free of
// the site chrome. SiteCardPage loads them around a card that is already on
// screen; neither one ever stands in for the card.

// A control the visitor can reach: the toggle sits in the phone menu, which
// is closed when the header arrives, below the width where the menu button
// shows (siteChrome.css).
function shown(element) {
  for (let node = element; node; node = node.parentElement) {
    const style = window.getComputedStyle(node);
    if (style.display === "none" || style.visibility === "hidden") return false;
  }
  return true;
}

// focusHandOff names the plain header's control that held focus as it left
// (SiteCardPage.jsx); the matching control here takes it: the brand link for
// Home, the toggle, or the menu button that opens the menu holding the toggle.
export function SiteCardHeader({ focusHandOff }) {
  const anchorRef = useRef(null);
  useLayoutEffect(() => {
    const target = focusHandOff?.current;
    if (!target) return;
    focusHandOff.current = null;
    const header = anchorRef.current?.nextElementSibling;
    if (!header?.matches("header.site-head")) return;
    const toggle = header.querySelector(".site-head__nav .land-lang");
    const control = target === "home"
      ? header.querySelector(".site-head__brand")
      : toggle && shown(toggle) ? toggle : header.querySelector(".site-head__menu");
    control?.focus();
  }, [focusHandOff]);
  // An empty, hidden marker just before the header finds it without a
  // wrapper, which would end the header's sticky reach at its own height.
  return (
    <>
      <span ref={anchorRef} hidden />
      <SiteHeader />
    </>
  );
}

// The short footer on a page whose job is one form, the full footer on the
// others.
export function SiteCardFooter({ full = false }) {
  return <SiteFooter short={!full} />;
}
