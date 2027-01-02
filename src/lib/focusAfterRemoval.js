// A control that takes itself away once it has worked (Try again on a notice
// that is then gone) drops keyboard focus on the page body, and the next Tab
// starts again at the top. These put focus on the name of what is left around
// it instead.

// The name of a part of the page: the element that labels it, or the button
// that label sits in, or else its first heading.
function nameOf(part) {
  const label = part.getAttribute("aria-labelledby")?.split(/\s+/u)[0];
  const named = label ? part.ownerDocument.getElementById(label) : null;
  // A card whose title is the page's own title does not draw it again (WorkspaceCardTitle).
  if (named?.hidden) return [...part.ownerDocument.querySelectorAll("h1")].find((title) => title.textContent.trim() === named.textContent.trim());
  return named?.closest("button") ?? named ?? part.querySelector("h1, h2, h3, h4, h5, h6");
}

function focusName(node) {
  if (node.tagName !== "BUTTON" && !node.hasAttribute("tabindex")) {
    node.setAttribute("tabindex", "-1");
    node.addEventListener("blur", () => node.removeAttribute("tabindex"), { once: true });
  }
  node.focus();
}

const CONTROLS = "a[href], button:not([disabled]), input:not([disabled]):not([type='hidden']), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex='-1'])";

// How long focus goes on to a control that comes later. After that the person
// may be reading where they stand.
const WAIT_MS = 1000;

// Call when a control inside `part` has just taken itself away and `part` is
// loading again. Focus waits on what `part` shows, or on the name around it
// while it shows nothing, and goes to its first control when one comes within a
// second. Later it only moves when what it stands on has left the page. It
// stops at that control, and at once when the person moves on. Returns the way
// to stop it.
export function holdFocusIn(part) {
  const doc = part.ownerDocument;
  let held = null;
  let stands = null;
  let until = 0;
  const observer = new MutationObserver(place);
  const moved = (event) => { if (event.target !== held) stop(); };
  function stop() {
    observer.disconnect();
    doc.removeEventListener("focusin", moved);
    doc.removeEventListener("pointerdown", stop, true);
  }
  function place() {
    if (!stands?.isConnected) until = Date.now() + WAIT_MS;
    else if (Date.now() >= until) return;
    for (const control of part.querySelectorAll(CONTROLS)) {
      if (control.closest("[hidden], [inert]")) continue;
      held = control;
      control.focus();
      if (doc.activeElement === control) { stop(); return; }
    }
    const shown = part.firstElementChild;
    if (shown) {
      if (shown === doc.activeElement) return;
      held = shown;
      if (!shown.hasAttribute("tabindex")) shown.setAttribute("tabindex", "-1");
      shown.focus();
      if (shown === doc.activeElement) { stands = shown; return; }
    }
    // Nothing to show here, or not yet: a panel can read before it shows. Nor
    // can an element without a box of its own take focus. The part around it can
    // draw its name anew meanwhile, so that part is watched as well.
    for (let around = part.parentElement; around && around !== doc.body; around = around.parentElement) {
      const name = nameOf(around);
      if (!name) continue;
      if (name === doc.activeElement) return;
      held = stands = name;
      focusName(name);
      observer.observe(around, { childList: true, subtree: true });
      return;
    }
    stop();
  }
  doc.addEventListener("focusin", moved);
  doc.addEventListener("pointerdown", stop, true);
  observer.observe(part, { childList: true, subtree: true, attributes: true, attributeFilter: ["disabled", "hidden"] });
  place();
  return stop;
}

// Puts focus on the name of `part`, or of what stands around it, unless something
// else has focus. For a control that is gone already: a part that is hidden while its
// code loads (Suspense) loses focus before the control in it leaves.
export function focusNameOf(part) {
  const doc = part.ownerDocument;
  if (doc.activeElement && doc.activeElement !== doc.body) return;
  for (let around = part; around && around !== doc.body; around = around.parentElement) {
    const name = nameOf(around);
    if (name) { focusName(name); return; }
  }
}

// Call while `node` is still on the page and about to leave it. Nothing moves
// when focus is elsewhere, or when something else has taken it by then.
export function keepFocusNear(node) {
  const doc = node?.ownerDocument;
  if (!doc || !node.contains(doc.activeElement)) return;
  const dialog = node.closest('[role="dialog"]');
  const around = [];
  for (let part = node.parentElement; part && part !== doc.body; part = part.parentElement) around.push(part);
  queueMicrotask(() => {
    // A dialog that closed with it hands focus back to its own opener.
    if (dialog && !dialog.isConnected) return;
    if (node.isConnected || (doc.activeElement && doc.activeElement !== doc.body)) return;
    for (const part of around) {
      if (!part.isConnected || part.closest("[inert]")) continue;
      const name = nameOf(part);
      if (name) { focusName(name); return; }
    }
  });
}
