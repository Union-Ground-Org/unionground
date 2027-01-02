// REQ-UG-ORG-RESOURCE-HTML-FORMS-20261030: an organization's own
// fillable HTML forms.
//
// An organization administrator imports the organization's form file. Before
// it is stored, prepareBlankOrganizationForm() makes it a reusable blank
// template: entered values, chosen answers, text area contents, reset defaults
// (data-default), saved signatures and earlier export controls are removed,
// while the official wording, labels, choices, scripts, stylesheets and the
// organization's own print/PDF builder stay byte-for-byte. Parsing never runs
// the file's scripts.
//
// Members fill the form inside /org-form-frame.html (an opaque-origin sandbox
// with its own Content-Security-Policy), with organizationFormKit.js added by
// buildOrganizationFormFrameDocument(). A completed form is the member's own:
// it is saved to their device as one self-contained HTML file, reopened from
// that file, and never uploaded or turned back into a template.

import { TWELVE_HOUR_CLOCK, localeFor } from "./i18n/format.js";
import {
  ORG_FORM_ACTIONS_ID,
  ORG_FORM_FRAME_ATTRIBUTE,
  ORG_FORM_INSTANCE_ATTRIBUTE,
  ORG_FORM_KIT_COPY_ID,
  ORG_FORM_KIT_ID,
  ORG_FORM_KIT_SOURCE,
  ORG_FORM_KIT_STYLE,
  ORG_FORM_KIT_STYLE_ID,
  ORG_FORM_SIGNATURES_ID,
} from "./organizationFormKit.js";

export const ORG_FORM_MAX_BYTES = 4 * 1024 * 1024;
// A completed file is the template plus the kit, the entered answers and the
// signature data, so it may grow past the template limit. Saved files are
// read with this separate, larger allowance (the picker checks it too).
export const ORG_FORM_SAVED_MAX_BYTES = 16 * 1024 * 1024;
export const ORG_FORM_FRAME_PATH = "/org-form-frame.html";
// No same-origin: the form's own scripts run in an opaque origin and can read
// nothing of the app. Downloads (Save, the form's PDF) and modals (print) stay
// available inside the frame. No popups and no top navigation: a new top-level
// window would leave these limits, and the app's own Save and Email HTML
// actions replace the form's email links. A frame can still navigate itself,
// which no sandbox or CSP setting blocks, so only forms an organization
// administrator imported under attestation run here. Reopen a saved form
// using the published template, never the file's markup.
export const ORG_FORM_FRAME_SANDBOX = "allow-scripts allow-downloads allow-forms allow-modals";

export class OrganizationFormError extends Error {
  constructor(code) {
    super(code);
    this.name = "OrganizationFormError";
    this.code = code;
  }
}

const VALUE_FREE_INPUTS = new Set(["checkbox", "radio", "button", "submit", "reset", "image", "file"]);
// One id or class token that names a signature: "sig", "m-sig-grievant",
// "sig2", "signature", "esignature-box"; never a word such as "design".
const SIGNATURE_TOKEN = /(^|[-_])sigs?($|[-_\d])|signature/i;
// Editable answer areas a form fills like a field; "false" opts a node out.
const EDITABLE_ANSWER_SELECTOR = "[contenteditable]:not([contenteditable=false])";
// Kit nodes, and the export controls an earlier standalone conversion added.
const SUPERSEDED_SELECTORS = [
  `#${ORG_FORM_KIT_ID}`, `#${ORG_FORM_KIT_STYLE_ID}`, `#${ORG_FORM_KIT_COPY_ID}`, `#${ORG_FORM_ACTIONS_ID}`,
  `#${ORG_FORM_SIGNATURES_ID}`, "#ug-html-export", "#ug-html-actions-style", ".ug-html-actions", ".ug-html-toolbar-button",
];

export function htmlByteLength(html) {
  return new TextEncoder().encode(String(html ?? "")).length;
}

function parse(html, DOMParserImpl, maxBytes = ORG_FORM_MAX_BYTES) {
  if (typeof html !== "string" || html.trim() === "") throw new OrganizationFormError("not_html");
  if (htmlByteLength(html) > maxBytes) throw new OrganizationFormError(maxBytes === ORG_FORM_MAX_BYTES ? "too_large" : "saved_too_large");
  const Parser = DOMParserImpl || globalThis.DOMParser;
  const doc = new Parser().parseFromString(html, "text/html");
  if (!doc?.documentElement || !doc.body) throw new OrganizationFormError("not_html");
  return doc;
}

function serialize(doc) {
  return `<!doctype html>\n${doc.documentElement.outerHTML}`;
}

function removeSuperseded(doc) {
  let removed = 0;
  for (const selector of SUPERSEDED_SELECTORS) {
    for (const node of doc.querySelectorAll(selector)) {
      node.remove();
      removed += 1;
    }
  }
  return removed;
}

function namesSignature(node) {
  return ["id", "class"].some((attribute) => (node.getAttribute(attribute) || "").split(/\s+/).some((token) => SIGNATURE_TOKEN.test(token)));
}

// The image itself or any ancestor up to the document element.
function inSignatureArea(image) {
  for (let node = image; node && node.nodeType === 1; node = node.parentElement) {
    if (namesSignature(node)) return true;
  }
  return false;
}

function fieldName(element, index) {
  return element.getAttribute("id") || element.getAttribute("name") || `${element.tagName.toLowerCase()}-${index + 1}`;
}

export function isCompletedOrganizationForm(html, DOMParserImpl) {
  const doc = parse(html, DOMParserImpl, ORG_FORM_SAVED_MAX_BYTES);
  return doc.documentElement.hasAttribute(ORG_FORM_INSTANCE_ATTRIBUTE) || Boolean(doc.getElementById(ORG_FORM_SIGNATURES_ID));
}

// Returns the blank template and what was removed. The report names fields by
// id or name only; it never repeats a removed value.
export function prepareBlankOrganizationForm(html, { DOMParserImpl } = {}) {
  const doc = parse(html, DOMParserImpl);
  const root = doc.documentElement;
  // A saved file in the earlier format carries only its signature data, not
  // the root marker; it is a member's completed form all the same
  // (PR 6599).
  if (root.hasAttribute(ORG_FORM_INSTANCE_ATTRIBUTE) || doc.getElementById(ORG_FORM_SIGNATURES_ID)) throw new OrganizationFormError("completed_instance");
  const fields = [...doc.querySelectorAll("input, textarea, select")];
  if (fields.length === 0) throw new OrganizationFormError("no_fields");

  const removedExportControls = removeSuperseded(doc);
  root.removeAttribute(ORG_FORM_FRAME_ATTRIBUTE);
  const cleared = new Set();
  fields.forEach((element, index) => {
    let changed = false;
    const tag = element.tagName.toLowerCase();
    if (tag === "input") {
      const type = (element.getAttribute("type") || "text").toLowerCase();
      if (!VALUE_FREE_INPUTS.has(type) && element.hasAttribute("value")) {
        changed = element.getAttribute("value") !== "";
        element.setAttribute("value", "");
      }
      if (element.hasAttribute("checked")) {
        changed = true;
        element.removeAttribute("checked");
      }
    } else if (tag === "textarea") {
      changed = element.textContent.trim() !== "";
      element.textContent = "";
    } else {
      const options = [...element.querySelectorAll("option")];
      const chosen = options.filter((option) => option.hasAttribute("selected"));
      let empty = options.find((option) => (option.getAttribute("value") ?? option.textContent) === "");
      if (chosen.some((option) => option !== empty)) changed = true;
      for (const option of chosen) option.removeAttribute("selected");
      if (!element.hasAttribute("multiple")) {
        if (!empty) {
          empty = doc.createElement("option");
          empty.setAttribute("value", "");
          empty.textContent = "Select an option";
          element.insertBefore(empty, element.firstChild);
        }
        empty.setAttribute("selected", "selected");
      }
    }
    if (element.hasAttribute("data-default")) {
      changed = changed || element.getAttribute("data-default") !== "";
      element.removeAttribute("data-default");
    }
    if (changed) {
      cleared.add(fieldName(element, index));
      // A formerly fixed value (an employer, a unit) must now be fillable,
      // whether it was locked readonly, disabled or by a disabled fieldset.
      element.removeAttribute("readonly");
      element.removeAttribute("disabled");
      element.closest("fieldset[disabled]")?.removeAttribute("disabled");
    }
  });
  // An editable answer area (contenteditable) is an answer like a field: the
  // kit saves its contents, so a template must start with it empty.
  const editables = [...doc.querySelectorAll(EDITABLE_ANSWER_SELECTOR)].filter((node) => !node.parentElement?.closest(EDITABLE_ANSWER_SELECTOR));
  editables.forEach((node, index) => {
    if (node.textContent.trim() !== "" || node.querySelector("img, svg, canvas")) cleared.add(fieldName(node, index));
    node.replaceChildren();
  });
  for (const node of doc.querySelectorAll("[data-default]")) {
    if (node.getAttribute("data-default") !== "") cleared.add(fieldName(node, 0));
    node.removeAttribute("data-default");
  }
  let removedSignatureImages = 0;
  for (const image of doc.querySelectorAll("img[src^='data:image']")) {
    if (inSignatureArea(image)) {
      image.removeAttribute("src");
      removedSignatureImages += 1;
    }
  }
  return {
    html: serialize(doc),
    title: (doc.title || "").trim(),
    fieldCount: fields.length + editables.length,
    clearedFieldIds: [...cleared],
    removedExportControls,
    removedSignatureImages,
  };
}

const TEMPLATE_HASH = "data-ug-template-sha256";

// The document a frame loads: the blank template or its restored answers,
// with the kit (and its copy) in place of any earlier copy of it. catalogForm:
// a page of the union catalog, not a form an organization laid out itself.
export function buildOrganizationFormFrameDocument(html, { copy = {}, embedded = true, documentSha256, catalogForm = false, DOMParserImpl } = {}) {
  const doc = parse(html, DOMParserImpl, ORG_FORM_SAVED_MAX_BYTES);
  if (documentSha256) doc.documentElement.setAttribute(TEMPLATE_HASH, documentSha256);
  // Regenerate profile marks from our copy, never a file-supplied span.
  for (const field of doc.querySelectorAll("input[data-ug-profile-filled], textarea[data-ug-profile-filled]")) {
    if (field.nextElementSibling?.matches("span.ug-profile-filled")) continue;
    const note = doc.createElement("span");
    note.className = "ug-profile-filled";
    note.textContent = copy.profileFilled;
    field.after(note);
  }
  for (const selector of [`#${ORG_FORM_KIT_ID}`, `#${ORG_FORM_KIT_STYLE_ID}`, `#${ORG_FORM_KIT_COPY_ID}`, `#${ORG_FORM_ACTIONS_ID}`]) {
    for (const node of doc.querySelectorAll(selector)) node.remove();
  }
  if (embedded) doc.documentElement.setAttribute(ORG_FORM_FRAME_ATTRIBUTE, "embedded");
  else doc.documentElement.removeAttribute(ORG_FORM_FRAME_ATTRIBUTE);
  const style = doc.createElement("style");
  style.id = ORG_FORM_KIT_STYLE_ID;
  style.textContent = ORG_FORM_KIT_STYLE;
  (doc.head || doc.documentElement).appendChild(style);
  // The kit writes the zone's short name behind it, as formatZoneInstant does.
  const clock = { locale: localeFor(copy.lang), options: { dateStyle: "long", timeStyle: "short", hourCycle: TWELVE_HOUR_CLOCK } }; // zone-labelled
  const copyNode = doc.createElement("script");
  copyNode.setAttribute("type", "application/json");
  copyNode.id = ORG_FORM_KIT_COPY_ID;
  copyNode.textContent = JSON.stringify({ ...copy, clock, ...(catalogForm === true ? { catalogForm } : {}) }).replace(/</g, "\\u003c");
  doc.body.appendChild(copyNode);
  const kit = doc.createElement("script");
  kit.id = ORG_FORM_KIT_ID;
  kit.textContent = ORG_FORM_KIT_SOURCE;
  doc.body.appendChild(kit);
  return serialize(doc);
}

// A completion marker identifies the file format, not who published it.
export function readSavedOrganizationForm(html, { DOMParserImpl } = {}) {
  const doc = parse(html, DOMParserImpl, ORG_FORM_SAVED_MAX_BYTES);
  const completed = doc.documentElement.hasAttribute(ORG_FORM_INSTANCE_ATTRIBUTE) || Boolean(doc.getElementById(ORG_FORM_SIGNATURES_ID));
  if (!completed) throw new OrganizationFormError("not_saved_form");
  if (!doc.querySelector("input, textarea, select")) throw new OrganizationFormError("no_fields");
  return { doc, title: (doc.title || "").trim() };
}

// Keep common typed and pasted formatting, including paragraph boundaries,
// but never copy a device node, its attributes or any active content.
function copyEditableText(answer, field) {
  const formatting = "br, p, div, span, b, strong, i, em, u, s, sub, sup, ul, ol, li, blockquote";
  for (const child of answer.querySelectorAll("*")) {
    if (child.namespaceURI !== "http://www.w3.org/1999/xhtml" || !child.matches(formatting)) return false;
    for (const name of child.getAttributeNames()) child.removeAttribute(name);
  }
  const doc = field.ownerDocument;
  const walker = doc.createTreeWalker(answer, 5); // SHOW_ELEMENT | SHOW_TEXT
  const copies = new Map([[answer, field]]);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const copy = node.nodeType === 3 ? doc.createTextNode(node.data) : doc.createElement(node.localName);
    copies.get(node.parentNode).appendChild(copy);
    copies.set(node, copy);
  }
  return true;
}

// A published custom builder may relabel a field for printing. Ignore only
// plain label text tied to the same unique control; restore the organization's
// wording. A missing, moved or redacted field never gets a second source.
function matchesTemplate(source, target) {
  if (target.documentElement.isEqualNode(source.documentElement)) return true;
  if (![...target.scripts].some((script) => script.textContent.includes("_buildSnapshotHTML"))) return false;
  const comparison = source.cloneNode(true);
  const labels = target.querySelectorAll("label[for]");
  const exported = comparison.querySelectorAll("label[for]");
  if (labels.length !== exported.length) return false;
  const ids = new Set();
  for (const node of target.querySelectorAll("[id]")) {
    if (ids.has(node.id)) return false;
    ids.add(node.id);
  }
  for (const [index, label] of labels.entries()) {
    const other = exported[index];
    if (label.htmlFor !== other.htmlFor || !label.control || label.childElementCount || other.childElementCount) continue;
    other.textContent = label.textContent;
  }
  return target.documentElement.isEqualNode(comparison.documentElement);
}

// Project a file onto a fresh copy of the organization's form. Only ordinary
// answer values may vary. Compare the rest of the DOM, including scripts,
// event attributes and URLs, before returning the rebuilt document.
function restoreAnswers(source, html) {
  const target = parse(html);
  const hosts = "div, p, span, section, article, aside, main, header, footer, address, blockquote, pre, li, dt, dd, td, th, caption, figcaption, h1, h2, h3, h4, h5, h6, b, i, em, strong, small, u, s, code, mark";
  const selector = `input, textarea, select option, :is(${hosts})${EDITABLE_ANSWER_SELECTOR}`;
  const answers = source.querySelectorAll(selector);
  const fields = target.querySelectorAll(selector);
  if (fields.length !== answers.length) return null;
  for (const [index, field] of fields.entries()) {
    const answer = answers[index];
    if (field.tagName !== answer.tagName) return null;
    const kind = answer.getAttribute("data-ug-profile-filled");
    if (field.matches("input, textarea") && /^[a-z]+$/i.test(kind || "")) field.setAttribute("data-ug-profile-filled", kind);
    if (field.tagName === "INPUT") {
      if (field.type === "checkbox" || field.type === "radio") {
        if (answer.hasAttribute("checked")) field.setAttribute("checked", "checked");
      } else if (!VALUE_FREE_INPUTS.has(field.type) && answer.hasAttribute("value")) {
        field.setAttribute("value", answer.getAttribute("value"));
      }
    } else if (field.tagName === "OPTION") {
      if (answer.hasAttribute("selected")) field.setAttribute("selected", "selected");
      else field.removeAttribute("selected");
    } else if (field.tagName === "TEXTAREA") {
      field.textContent = answer.textContent;
    } else if (field.namespaceURI !== "http://www.w3.org/1999/xhtml" || !copyEditableText(answer, field)) {
      return null;
    }
  }
  if (!matchesTemplate(source, target)) return null;
  target.documentElement.setAttribute(ORG_FORM_INSTANCE_ATTRIBUTE, "completed");
  return target;
}

export async function matchSavedOrganizationForm(saved, api) {
  const source = saved.doc.cloneNode(true);
  const root = source.documentElement;
  const hash = root.getAttribute(TEMPLATE_HASH);
  root.removeAttribute(TEMPLATE_HASH);
  root.removeAttribute(ORG_FORM_INSTANCE_ATTRIBUTE);
  const signatures = saved.doc.getElementById(ORG_FORM_SIGNATURES_ID);
  if (signatures && !signatures.matches('script[type="application/json"]')) return null;
  source.getElementById(ORG_FORM_SIGNATURES_ID)?.remove();
  for (const id of [ORG_FORM_KIT_ID, ORG_FORM_KIT_STYLE_ID, ORG_FORM_KIT_COPY_ID]) {
    source.getElementById(id)?.remove();
  }
  for (const field of source.querySelectorAll("input, textarea")) {
    field.removeAttribute("data-ug-af");
    if (field.hasAttribute("data-ug-profile-filled") && field.nextElementSibling?.matches("span.ug-profile-filled")) field.nextElementSibling.remove();
  }
  // The hash is a lookup hint only. Older snapshots lack it. Both reads
  // are scoped to active forms in the current member's organization.
  const documents = await api.listOrganizationFormDocuments();
  for (const entry of documents) {
    if (hash && hash !== entry.documentSha256) continue;
    const full = await api.getOrganizationFormDocument(entry.id);
    const restored = restoreAnswers(source, full.html);
    if (!restored) continue;
    if (signatures) {
      const data = restored.createElement("script");
      data.id = ORG_FORM_SIGNATURES_ID;
      data.type = "application/json";
      data.textContent = JSON.stringify(JSON.parse(signatures.textContent)).replace(/</g, "\\u003c");
      restored.body.appendChild(data);
    }
    const html = serialize(restored);
    if (htmlByteLength(html) > ORG_FORM_SAVED_MAX_BYTES) return null;
    return { html, title: full.title || saved.title, documentSha256: full.documentSha256 };
  }
  return null;
}

// Render as React text only: no frame, live controls or file-supplied URLs.
export function savedOrganizationFormText({ doc }) {
  for (const node of doc.querySelectorAll("script, style, template, noscript, iframe, object, input[type=hidden], input[type=password]")) node.remove();
  for (const field of doc.querySelectorAll("input, textarea, select")) {
    let value = field.value;
    if (field.type === "checkbox" || field.type === "radio") value = field.checked ? "☑" : "☐";
    if (field.tagName === "SELECT") value = [...field.selectedOptions].map((option) => option.textContent).join(", ");
    field.replaceWith(" " + value + "\n");
  }
  return doc.body.textContent.trim();
}

export function organizationFormFileName(title) {
  const base = String(title ?? "").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80);
  return `${base || "form"}.html`;
}

export async function sha256Hex(text, subtle = globalThis.crypto?.subtle) {
  if (!subtle) return null;
  const digest = await subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function downloadOrganizationFormHtml(html, title, { doc = globalThis.document, urls = globalThis.URL } = {}) {
  const name = organizationFormFileName(title);
  const file = new File([html], name, { type: "text/html" });
  const url = urls.createObjectURL(file);
  const link = doc.createElement("a");
  link.href = url;
  link.download = name;
  link.rel = "noopener";
  doc.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => urls.revokeObjectURL(url), 60_000);
  return { file, name };
}

// Email/share as HTML. Where the browser can share files, the system share
// sheet gets the HTML file; sending stays the member's own action there.
// Otherwise (or when that share is refused) the file downloads and an email
// draft opens, and the outcome says the member must attach the file: it never
// claims an attachment or a send.
export async function shareOrganizationFormHtml(html, title, {
  nav = globalThis.navigator,
  doc = globalThis.document,
  urls = globalThis.URL,
  draftBody = "Attach the downloaded file before sending:",
} = {}) {
  const name = organizationFormFileName(title);
  const file = new File([html], name, { type: "text/html" });
  if (nav?.canShare && nav?.share && nav.canShare({ files: [file] })) {
    try {
      await nav.share({ files: [file], title: title || name });
      return { outcome: "shared", name };
    } catch (error) {
      if (error?.name === "AbortError") return { outcome: "cancelled", name };
      // A refused share (for example, no user activation left) falls through
      // to the download and draft below.
    }
  }
  downloadOrganizationFormHtml(html, title, { doc, urls });
  const link = doc.createElement("a");
  link.href = `mailto:?subject=${encodeURIComponent(title || name)}&body=${encodeURIComponent(`${draftBody} ${name}`)}`;
  doc.body.appendChild(link);
  link.click();
  link.remove();
  return { outcome: "downloaded_with_draft", name };
}
