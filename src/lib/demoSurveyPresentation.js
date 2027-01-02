import { t } from "./i18n.js";
import { fetchLegalDeployment, legalReleaseContextFromFiles, runLegalOperation } from "./legalReleaseGate.js";
import { loadBundledLegalReleaseFiles } from "./legalReleaseLoader.js";
import "./demoSurveyPresentation.css";

const OFFERED_KEY = "ug:demo-survey-offered:v1";
const MAIN = "main#main-content";
// The shell names the page it shows on main (data-view); Home is "today".
const HOME_VIEW = "today";
const shellOnHome = (doc) => doc?.querySelector(MAIN)?.dataset?.view === HOME_VIEW;

// The compact Home offer opens the SDK's inline survey only on request.
// On other pages it waits off screen and returns with its state intact.
export async function loadDemoSurveyPresentation(options, files, fetcher = globalThis.fetch) {
  files ??= await loadBundledLegalReleaseFiles();
  const deployment = await fetchLegalDeployment(files, fetcher);
  return presentDemoSurvey({ ...options, files: { ...files, deployment } });
}

// Callers pass the release files; without them the offer stays closed.
export function presentDemoSurvey({ display, fallbackHref, description, onDismiss, doc = globalThis.document, files, isEnabled = () => true, onHome = () => shellOnHome(doc) }) {
  const main = doc?.querySelector(MAIN);
  if (!main || doc.getElementById("ug-demo-survey-slot") || !isEnabled()) return null;
  try {
    const context = legalReleaseContextFromFiles(files);
    const path = "demo-survey-offer";
    if (!context.gatedPaths.some((entry) => entry.id === path)) return null;
    const publication = runLegalOperation("web", path, context, () => {
      const storage = window.sessionStorage;
      if (storage.getItem(OFFERED_KEY)) return false;
      storage.setItem(OFFERED_KEY, "1");
      return true;
    });
    if (!publication.result) return null;
  } catch { return null; }

  const lang = doc.documentElement.lang || "en";
  const section = doc.createElement("section");
  section.className = "demo-survey-slot";
  section.setAttribute("aria-label", t(lang, "demo.feedback"));
  const canOpenSurvey = typeof display === "function";
  const open = doc.createElement(canOpenSurvey ? "button" : "a");
  open.className = "dialog-secondary";
  open.textContent = t(lang, "demo.feedback");
  if (canOpenSurvey) {
    open.type = "button";
    open.setAttribute("aria-controls", "ug-demo-survey-slot");
    open.setAttribute("aria-expanded", "false");
  } else {
    open.href = fallbackHref || "/contact#contact-help";
  }
  let descriptionNode = null;
  if (description) {
    descriptionNode = doc.createElement("p");
    descriptionNode.className = "demo-survey-description";
    descriptionNode.textContent = description;
    descriptionNode.id = "ug-demo-survey-description";
    open.setAttribute("aria-describedby", descriptionNode.id);
  }
  const close = doc.createElement("button");
  close.type = "button";
  close.className = "dialog-secondary demo-survey-close";
  close.textContent = t(lang, "dialogs.close");
  const slot = doc.createElement("div");
  slot.id = "ug-demo-survey-slot";
  slot.hidden = true;
  section.append(open, close, ...(descriptionNode ? [descriptionNode] : []), ...(canOpenSurvey ? [slot] : []));
  let removed = false;
  let opened = false;
  const remove = () => { removed = true; section.remove(); };
  const place = () => {
    if (removed) return;
    if (!onHome()) {
      section.remove();
      return;
    }
    const target = doc.querySelector(MAIN);
    if (target && section.parentElement !== target) target.prepend(section);
  };
  const dismiss = () => {
    if (removed) return;
    const restoreFocus = section.contains(doc.activeElement);
    remove();
    if (restoreFocus) doc.querySelector(MAIN)?.focus({ preventScroll: true });
    onDismiss();
  };
  close.addEventListener("click", dismiss);
  section.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    dismiss();
  });
  if (canOpenSurvey) open.addEventListener("click", () => {
    if (removed || opened) return;
    opened = true;
    open.setAttribute("aria-expanded", "true");
    slot.hidden = false;
    open.hidden = true;
    close.focus({ preventScroll: true });
    try { display("#ug-demo-survey-slot"); } catch { remove(); }
  });
  place();
  return { remove, place };
}
