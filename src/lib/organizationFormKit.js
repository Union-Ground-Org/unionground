// REQ-UG-ORG-RESOURCE-HTML-FORMS-20261030: the small script and style
// every organization HTML form carries while a member fills it, and inside the
// self-contained HTML file a member saves. It never changes the organization's
// own scripts, print layout or PDF builder; it only adds these on top of them:
//
// * snapshot: the whole document with the entered values written into the
// markup (inputs, choices, text areas, editable text) and the signatures
// saved as data, marked data-ug-form-instance="completed" so it can never
// be imported back as a blank template.
// * on load, the saved signatures are drawn again (the form's own signature
// pads through their getData/setData, or plain signature canvases).
// * inside the app (data-ug-form-frame="embedded"), the parent page asks for
// the snapshot and for printing over postMessage; the app owns Save,
// Email and Print there. A page-capture PDF builder (html2canvas) cannot
// run in the opaque-origin sandbox, so in the app it reports that and
// points to Print or the saved file, where the builder runs unchanged.
// * opened on its own (a saved file), it shows Save HTML, Email HTML and
// Print. Email shares the file where the browser can; otherwise it
// downloads the file, opens an email draft and says plainly that the file
// must be attached by hand. Nothing is ever sent automatically.
// * an answer longer than its box prints whole on an added page
// after the form, under the name of its box, and a mark such as [1] in the
// box points there. The form says so under the box where there is room,
// and with the box's name in a line that stays in view. What fits is
// judged on the printed page, whatever the window is. Print, Save HTML and
// Email HTML are never held back, and none of this is saved into the file.
// * a catalog question with several ruled lines, each a box of its own: an answer that is too long for its line goes on in the empty
// lines under it, on paper only, and just what is left goes to the added
// page. The answer itself stays in the box it was typed into.
//
// The source is a plain string (no template substitutions) so the exact bytes
// travel into the saved file. Keep it ES2017 and free of backticks.

export const ORG_FORM_KIT_ID = "ug-org-form-kit";
export const ORG_FORM_KIT_STYLE_ID = "ug-org-form-kit-style";
export const ORG_FORM_KIT_COPY_ID = "ug-org-form-kit-copy";
export const ORG_FORM_ACTIONS_ID = "ug-org-form-actions";
export const ORG_FORM_SIGNATURES_ID = "ug-saved-signatures";
export const ORG_FORM_INSTANCE_ATTRIBUTE = "data-ug-form-instance";
export const ORG_FORM_FRAME_ATTRIBUTE = "data-ug-form-frame";

// Contrast pairs measured for the standalone controls (16.42:1 text, 4.76:1
// border, 7.56:1 focus). Light only (REQ-UG-DISABLE-DARK-MODE-WEB-AND-MOBILE-20261105).
export const ORG_FORM_KIT_STYLE = [
  "#ug-org-form-actions{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:0;padding:8px 12px;background:#ffffff;color:#18202a;border-bottom:1px solid #64748b;font:14px/1.4 system-ui,sans-serif;box-sizing:border-box;max-width:100%}",
  "#ug-org-form-actions button{min-height:48px;min-width:48px;padding:10px 14px;border:1px solid #64748b;border-radius:8px;background:#ffffff;color:#18202a;font:600 14px/1.4 system-ui,sans-serif;cursor:pointer}",
  "#ug-org-form-actions button:focus-visible{outline:3px solid #075985;outline-offset:2px}",
  "#ug-org-form-actions p{flex-basis:100%;margin:0;min-height:1.4em}",
  "@media print{#ug-org-form-actions{display:none!important}}",
  // REQ-UG-FORMS-OFFER-WORKPLACE-AUTOFILL-20261030: the mark beside a
  // field filled from the member's profile (9.65:1).
  // The note under an answer that is cut uses the same line.
  ".ug-profile-filled,.ug-answer-cut{display:inline-block;margin:2px 0 0 6px;padding:1px 6px;border-radius:6px;background:#e7f4ec;color:#14532d;font:600 12px/1.4 system-ui,sans-serif}",
  "#ug-org-form-cut{margin:0;background:#ffffff;color:#18202a;font:14px/1.4 system-ui,sans-serif}",
  "#ug-org-form-cut:not(:empty){position:sticky;top:0;z-index:10;padding:8px 12px;border-bottom:1px solid #64748b}",
  "html:has(#ug-org-form-cut:not(:empty)){scroll-padding-top:56px}",
  "@media print{.ug-profile-filled,.ug-answer-cut,#ug-org-form-cut{display:none!important}}",
  // While the page is laid out as it prints: the notes take no room, and
  // nothing glides from one layout to the other.
  "[data-ug-measuring] :is(.ug-profile-filled,.ug-answer-cut,#ug-org-form-cut,#ug-org-form-actions){display:none!important}",
  "[data-ug-measuring],[data-ug-measuring] *{transition:none!important}",
  // The mark over the end of a box whose answer goes on. It takes no
  // room in the form's own layout.
  ".ug-cut-mark{display:none}",
  "@media print{.ug-cut-mark:not(:empty){display:block!important;visibility:visible!important;position:absolute!important}}",
  // An answer that goes on in the empty lines under it: on paper each line
  // shows its own words, in the look of the page's boxes.
  ".ug-line-part{display:none}",
  "@media print{.ug-line-part{display:flex!important;visibility:visible!important;position:absolute!important;inset:0;align-items:center;box-sizing:border-box;padding:0 calc(.25em + 1px);white-space:pre;font-size:var(--s);line-height:1.15}[data-ug-lined]{visibility:hidden!important}}",
  ".ug-cut-mark{box-sizing:border-box;width:max-content;padding:0 .2em;background:#ffffff;color:#000000;font:600 11px/1.15 system-ui,sans-serif;white-space:nowrap;-webkit-print-color-adjust:exact;print-color-adjust:exact}",
  ".sheet .fld>.ug-cut-mark{right:1px;bottom:1px;font-size:calc(var(--s) * .9)}",
  // The added page. It stands after the body, out of reach of the form's own
  // rules, on a page with margins of its own.
  "#ug-org-form-rest{display:none}",
  "@page ug-rest{margin:.6in;@bottom-right{content:counter(page);font:12px system-ui,sans-serif}}",
  "@supports not (anchor-name:--a){.ug-cut-mark{margin-left:-2.4em}}",
  "@media print{#ug-org-form-rest,#ug-org-form-rest>*{display:block!important}#ug-org-form-rest{page:ug-rest;break-before:page}html[data-ug-rest],html[data-ug-rest] body{height:auto!important;max-height:none!important}}",
  "#ug-org-form-rest,#ug-org-form-rest *{visibility:visible!important;box-sizing:border-box;margin:0;padding:0;border:0;background:#ffffff;color:#000000;font:400 medium/1.45 system-ui,sans-serif;text-align:start;text-transform:none;letter-spacing:normal}",
  "#ug-org-form-rest h2{font-size:1.25em;font-weight:700}",
  // One block for a name and its answer: Safari keeps a heading of its own
  // alone at the foot of a page.
  "#ug-org-form-rest .ug-rest-answer{margin-top:1.2em;white-space:pre-wrap;overflow-wrap:anywhere;orphans:3;widows:2}",
  "#ug-org-form-rest h3{display:inline!important;font-weight:700}",
  "#ug-org-form-rest .ug-rest-form{font-weight:600;overflow-wrap:anywhere}",
  // Boxes that lie on a picture of the page have no room under them: there the
  // note is for a screen reader, and the status line shows it.
  ".ug-answer-cut[data-ug-no-room]{position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip-path:inset(50%);white-space:nowrap}",
  // The frame loads no remote icon font, so an icon ligature would show its
  // name; the phone step navigation keeps its text labels instead.
  ".mobile-ui nav .material-symbols-outlined{display:none!important}",
  ".mobile-ui nav button{min-width:0;min-height:48px;padding-left:8px!important;padding-right:8px!important}",
].join("\n");

export const ORG_FORM_KIT_SOURCE = String.raw`(function () {
  "use strict";
  if (window.__ugOrgFormKit) return;
  window.__ugOrgFormKit = true;
  var root = document.documentElement;
  var embedded = root.getAttribute("data-ug-form-frame") === "embedded" && window.parent !== window;
  var copy = {};
  try {
    var copyNode = document.getElementById("ug-org-form-kit-copy");
    if (copyNode) copy = JSON.parse(copyNode.textContent || "{}") || {};
  } catch (error) { copy = {}; }
  function text(key, fallback) { return typeof copy[key] === "string" && copy[key] ? copy[key] : fallback; }
  function setStatus(message) {
    var node = document.getElementById("ug-org-form-status");
    if (node) node.textContent = message;
  }
  var SIGNATURE_NAME = /sig/i;
  function pads() { return window._sigPads && typeof window._sigPads === "object" ? window._sigPads : {}; }
  // A canvas is saved under its id, or, without one, under its position among
  // the document's canvases ("canvas 3"). A conforming HTML id never contains
  // a space, but an imported form may still carry a literal "canvas 3" id, so
  // a canvas with that exact id wins and the position is only the fallback.
  function canvasKey(canvas, index) { return canvas.id ? canvas.id : "canvas " + index; }
  function canvasFor(key) {
    var exact = document.getElementById(key);
    if (exact && exact.tagName === "CANVAS") return exact;
    var position = /^canvas (\d+)$/.exec(key);
    return position ? document.querySelectorAll("canvas")[Number(position[1])] || null : exact;
  }
  function signatureCanvases() {
    var live = pads();
    var found = [];
    Array.prototype.forEach.call(document.querySelectorAll("canvas"), function (canvas, index) {
      if (canvas.id && live[canvas.id]) return;
      if (canvas.hasAttribute("data-ug-signature") || SIGNATURE_NAME.test(canvas.id || "")
        || SIGNATURE_NAME.test(String(canvas.className || ""))) found.push({ key: canvasKey(canvas, index), canvas: canvas });
    });
    return found;
  }
  function collectSignatures() {
    var saved = { version: 1, pads: {}, canvases: {} };
    var live = pads();
    Object.keys(live).forEach(function (id) {
      var pad = live[id];
      try { if (pad && typeof pad.getData === "function") saved.pads[id] = pad.getData(); } catch (error) { /* keep the rest */ }
    });
    signatureCanvases().forEach(function (entry) {
      try { saved.canvases[entry.key] = entry.canvas.toDataURL("image/png"); } catch (error) { /* keep the rest */ }
    });
    return saved;
  }
  var SKIPPED_INPUTS = { file: true, button: true, submit: true, reset: true, image: true };
  function bakeValues(clone) {
    var live = document.querySelectorAll("input,select,textarea");
    var copies = clone.querySelectorAll("input,select,textarea");
    for (var i = 0; i < live.length; i += 1) {
      var source = live[i];
      var target = copies[i];
      if (!target || target.tagName !== source.tagName) continue;
      if (source.tagName === "INPUT") {
        var type = String(source.type || "text").toLowerCase();
        if (type === "checkbox" || type === "radio") {
          if (source.checked) target.setAttribute("checked", "checked");
          else target.removeAttribute("checked");
        } else if (!SKIPPED_INPUTS[type]) {
          target.setAttribute("value", source.value || "");
        }
      } else if (source.tagName === "TEXTAREA") {
        target.textContent = source.value || "";
      } else {
        var options = target.querySelectorAll("option");
        for (var j = 0; j < options.length; j += 1) {
          if (source.options[j] && source.options[j].selected) options[j].setAttribute("selected", "selected");
          else options[j].removeAttribute("selected");
        }
      }
    }
    var liveEditable = document.querySelectorAll("[contenteditable]:not([contenteditable=false])");
    var copyEditable = clone.querySelectorAll("[contenteditable]:not([contenteditable=false])");
    for (var k = 0; k < liveEditable.length; k += 1) {
      if (copyEditable[k]) copyEditable[k].innerHTML = liveEditable[k].innerHTML;
    }
  }
  function snapshot() {
    if (typeof window.syncMobileToDesktop === "function") {
      try { window.syncMobileToDesktop(); } catch (error) { /* the form's own sync is best effort */ }
    }
    var raw;
    if (typeof window._buildSnapshotHTML === "function") {
      raw = String(window._buildSnapshotHTML());
    } else {
      var clone = root.cloneNode(true);
      bakeValues(clone);
      raw = "<!doctype html>\n" + clone.outerHTML;
    }
    var doc = new DOMParser().parseFromString(raw, "text/html");
    var html = doc.documentElement;
    html.removeAttribute("data-ug-form-frame");
    html.setAttribute("data-ug-form-instance", "completed");
    var actions = doc.getElementById("ug-org-form-actions");
    if (actions) actions.parentNode.removeChild(actions);
    clearCuts(doc);
    var data = doc.getElementById("ug-saved-signatures");
    if (!data) {
      data = doc.createElement("script");
      data.setAttribute("type", "application/json");
      data.id = "ug-saved-signatures";
      doc.body.appendChild(data);
    }
    data.textContent = JSON.stringify(collectSignatures()).replace(/</g, "\\u003c");
    return "<!doctype html>\n" + html.outerHTML;
  }
  function restoreSignatures() {
    var node = document.getElementById("ug-saved-signatures");
    if (!node) return;
    var saved;
    try { saved = JSON.parse(node.textContent || "{}") || {}; } catch (error) {
      setStatus(text("restoreFailed", "A saved signature could not be restored. Check the signature boxes."));
      return;
    }
    var savedPads = saved.version === 1 ? saved.pads || {} : saved;
    var savedCanvases = saved.version === 1 ? saved.canvases || {} : {};
    var live = pads();
    Object.keys(savedPads).forEach(function (id) {
      var pad = live[id];
      if (pad && typeof pad.setData === "function") {
        try { pad.setData(savedPads[id]); } catch (error) {
          setStatus(text("restoreFailed", "A saved signature could not be restored. Check the signature boxes."));
        }
      }
    });
    Object.keys(savedCanvases).forEach(function (id) {
      var canvas = canvasFor(id);
      var source = savedCanvases[id];
      if (!canvas || !canvas.getContext || typeof source !== "string" || source.indexOf("data:image/") !== 0) return;
      var image = new Image();
      image.onload = function () {
        var context = canvas.getContext("2d");
        if (!context) return;
        context.clearRect(0, 0, canvas.width, canvas.height);
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
      };
      image.src = source;
    });
  }
  function fileName() {
    var base = String(document.title || "").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80);
    return (base || "form") + ".html";
  }
  function download(file) {
    var url = URL.createObjectURL(file);
    var link = document.createElement("a");
    link.href = url;
    link.download = file.name;
    link.rel = "noopener";
    document.body.appendChild(link);
    link.click();
    link.parentNode.removeChild(link);
    setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
  }
  function currentFile() { return new File([snapshot()], fileName(), { type: "text/html" }); }
  function saveHtml() {
    download(currentFile());
    setStatus(text("saved", "Saved. Open the HTML file to keep editing, print or send it."));
  }
  function emailHtml() {
    var file = currentFile();
    if (navigator.canShare && navigator.share && navigator.canShare({ files: [file] })) {
      return navigator.share({ files: [file], title: document.title || file.name }).then(function () {
        setStatus(text("shared", "Shared the HTML file. Sending it is up to the app you chose."));
      }, function (error) {
        if (error && error.name === "AbortError") setStatus(text("shareCancelled", "Sharing was cancelled. Nothing was sent."));
        else setStatus(text("shareFailed", "Sharing could not finish. Use Save HTML and attach the file to an email yourself."));
      });
    }
    download(file);
    var body = text("draftBody", "Attach the downloaded file before sending:") + " " + file.name;
    window.location.href = "mailto:?subject=" + encodeURIComponent(document.title || file.name) + "&body=" + encodeURIComponent(body);
    setStatus(text("drafted", "Downloaded the HTML file and opened an email draft. Attach the file yourself before sending; nothing was attached or sent."));
    return Promise.resolve();
  }
  function button(label, action) {
    var node = document.createElement("button");
    node.type = "button";
    node.textContent = label;
    node.addEventListener("click", action);
    return node;
  }
  function mountActions() {
    if (embedded || !document.body || document.getElementById("ug-org-form-actions")) return;
    var bar = document.createElement("div");
    bar.id = "ug-org-form-actions";
    offPicture(bar);
    bar.setAttribute("role", "region");
    bar.setAttribute("aria-label", text("region", "Save or send this form"));
    bar.appendChild(button(text("save", "Save HTML"), saveHtml));
    bar.appendChild(button(text("email", "Email HTML"), emailHtml));
    bar.appendChild(button(text("print", "Print"), function () { window.print(); }));
    var status = document.createElement("p");
    status.id = "ug-org-form-status";
    status.setAttribute("role", "status");
    status.setAttribute("aria-live", "polite");
    bar.appendChild(status);
    document.body.insertBefore(bar, document.body.firstChild);
    // Its own line, so "Saved" never wipes it and it can stay in view.
    var cutLine = document.createElement("p");
    cutLine.id = "ug-org-form-cut";
    offPicture(cutLine);
    cutLine.setAttribute("role", "status");
    cutLine.setAttribute("aria-live", "polite");
    document.body.insertBefore(cutLine, bar.nextSibling);
  }
  // An organization's own PDF button in a saved file takes a picture of the
  // screen (html2canvas); what this kit adds stays out of it.
  function offPicture(node) { node.setAttribute("data-html2canvas-ignore", ""); return node; }
  function post(message) { try { window.parent.postMessage(message, "*"); } catch (error) { /* parent gone */ } }
  // Profile autofill (REQ-UG-FORMS-OFFER-WORKPLACE-AUTOFILL-20261030):
  // list the empty text fields, fill only the ones the app sends after the
  // member's yes, mark each, and drop a mark once the member edits its field.
  var FILLED = "data-ug-profile-filled";
  var filling = false;
  // A label may hold the box itself: a text area's words are the answer.
  function labelText(label) {
    var copyOf = label.cloneNode(true);
    Array.prototype.forEach.call(copyOf.querySelectorAll("textarea,select,[contenteditable],.ug-profile-filled,.ug-answer-cut,.ug-cut-mark"), function (inner) { inner.parentNode.removeChild(inner); });
    return copyOf.textContent;
  }
  function fieldLabel(node) {
    var label = node.id ? document.querySelector("label[for=\"" + node.id.replace(/["\\]/g, "\\$&") + "\"]") : null;
    if (!label && node.closest) label = node.closest("label");
    var named = node.getAttribute("aria-label") || (label ? labelText(label) : "") || node.getAttribute("placeholder") || node.getAttribute("title") || "";
    return String(named).replace(/\s+/g, " ").trim().slice(0, 200);
  }
  function isText(node) {
    if (node.disabled || node.readOnly) return false;
    if (node.tagName === "TEXTAREA") return true;
    var type = String(node.getAttribute("type") || "text").toLowerCase();
    return type === "text" || type === "search";
  }
  // A form with phone and desktop views keeps a hidden mirror of each field.
  // Fields that share a name are listed once (the one the member can see,
  // else the first) and their hidden mirrors are filled with it; a field in a
  // later, still-hidden step is listed too, so it fills with the rest. Visible
  // controls are listed before hidden ones.
  function isShown(node) {
    for (var el = node; el && el.nodeType === 1; el = el.parentElement) {
      if (el.hidden) return false;
      var style = window.getComputedStyle ? window.getComputedStyle(el) : null;
      if (style && (style.display === "none" || style.visibility === "hidden")) return false;
    }
    return true;
  }
  // Mirrors share a name and an owner form; a same-name control of another
  // form (a witness's section, say) is a different field.
  function ownerOf(node) { return Array.prototype.indexOf.call(document.forms, node.form); }
  function mirrorKey(node) {
    var name = node.getAttribute("name");
    return name ? name + "\u0000" + ownerOf(node) : "";
  }
  function textFields() {
    var all = Array.prototype.filter.call(document.querySelectorAll("input,textarea"), isText);
    var byKey = {};
    var picked = [];
    all.forEach(function (node) {
      var key = mirrorKey(node);
      if (!key) { picked.push(node); return; }
      if (!Object.prototype.hasOwnProperty.call(byKey, key)) { byKey[key] = picked.length; picked.push(node); return; }
      if (!isShown(picked[byKey[key]]) && isShown(node)) picked[byKey[key]] = node;
    });
    return picked.filter(isShown).concat(picked.filter(function (node) { return !isShown(node); }));
  }
  function mirrorsOf(node) {
    var key = mirrorKey(node);
    if (!key) return [];
    return Array.prototype.filter.call(document.querySelectorAll("input,textarea"), function (other) {
      return other !== node && mirrorKey(other) === key && isText(other) && !isShown(other) && String(other.value || "") === "";
    });
  }
  function unmark(node) {
    node.removeAttribute(FILLED);
    var note = node.nextElementSibling;
    if (note && note.classList && note.classList.contains("ug-profile-filled")) note.parentNode.removeChild(note);
  }
  // The hidden mirrors this kit filled alongside a control, still marked.
  function filledMirrors(node) {
    var key = mirrorKey(node);
    if (!key) return [];
    return Array.prototype.filter.call(document.querySelectorAll("[" + FILLED + "]"), function (other) {
      return other !== node && mirrorKey(other) === key && !isShown(other);
    });
  }
  // An edit drops the mark, and the hidden mirrors filled with the profile
  // value follow the member's value from then on, so a saved file never keeps
  // a detail the member replaced.
  function watchFilled(node) {
    node.addEventListener("input", function onEdit() {
      if (filling) return;
      var mirrors = filledMirrors(node);
      unmark(node);
      mirrors.forEach(unmark);
      node.removeEventListener("input", onEdit);
      if (!mirrors.length) return;
      function follow() {
        mirrors.forEach(function (mirror) {
          if (String(mirror.value || "") === String(node.value || "")) return;
          filling = true;
          try {
            mirror.value = node.value;
            mirror.dispatchEvent(new Event("input", { bubbles: true }));
            mirror.dispatchEvent(new Event("change", { bubbles: true }));
          } finally { filling = false; }
        });
      }
      node.addEventListener("input", follow);
      node.addEventListener("change", follow);
      follow();
    });
  }
  function listFields() {
    return textFields().map(function (node, index) {
      node.setAttribute("data-ug-af", "f" + index);
      return { ref: "f" + index, name: String(node.getAttribute("name") || node.id || ""), label: fieldLabel(node), autocomplete: String(node.getAttribute("autocomplete") || ""), filled: String(node.value || "") !== "" };
    });
  }
  function fillFields(fills) {
    var filled = [];
    (Array.isArray(fills) ? fills : []).forEach(function (fill) {
      if (!fill || typeof fill.ref !== "string" || typeof fill.value !== "string") return;
      var node = document.querySelector("[data-ug-af=\"" + fill.ref.replace(/[^a-z0-9]/gi, "") + "\"]");
      if (!node || String(node.value || "") !== "") return;
      [node].concat(mirrorsOf(node)).forEach(function (target) {
        filling = true;
        try {
          target.value = fill.value.slice(0, 500);
          target.dispatchEvent(new Event("input", { bubbles: true }));
          target.dispatchEvent(new Event("change", { bubbles: true }));
        } finally { filling = false; }
        target.setAttribute(FILLED, String(fill.kind || "profile").replace(/[^A-Za-z]/g, ""));
        var note = document.createElement("span");
        note.className = "ug-profile-filled";
        offPicture(note);
        note.textContent = text("profileFilled", "From your profile");
        if (target.parentNode) target.parentNode.insertBefore(note, target.nextSibling);
        watchFilled(target);
      });
      filled.push(fill.ref);
    });
    return filled;
  }
  // An answer longer than its box. It stays stored whole. The page
  // keeps its layout and shows what fits, a mark such as [1] in the box points
  // to the added page, and there the answer prints whole. In doubt an answer
  // counts as too long: a line printed twice is better than a word lost.
  var CUT = "data-ug-answer-cut";
  var CUT_TYPES = { text: true, search: true, email: true, tel: true, url: true, number: true };
  var EDITABLE = "[contenteditable]:not([contenteditable=false])";
  var PAPER_WIDTH = 813; // a letter page at 96 pixels an inch, less its edge
  function answerFields() {
    return Array.prototype.filter.call(document.querySelectorAll("input,textarea,select," + EDITABLE), function (node) {
      if (node.tagName === "INPUT") return CUT_TYPES[String(node.getAttribute("type") || "text").toLowerCase()];
      return node.tagName === "TEXTAREA" || node.tagName === "SELECT" || !(node.parentElement && node.parentElement.closest(EDITABLE));
    });
  }
  function answerOf(node) {
    if (node.tagName === "INPUT" || node.tagName === "TEXTAREA") return String(node.value || "");
    if (node.tagName !== "SELECT") return String(node.innerText || node.textContent || "");
    return Array.prototype.filter.call(node.options, function (option) { return option.selected && option.value !== ""; })
      .map(function (option) { return option.textContent.replace(/\s+/g, " ").trim(); }).join("\n");
  }
  // A catalog page lays each box on a picture of the printed page and carries
  // its place there: width and height as a share of the page, and the size of
  // the letters. An organization's own form is laid out as the printed page
  // for the measure (onPaper).
  function paperBox(node) {
    var holder = node.closest ? node.closest(".fld") : null;
    var picture = holder && holder.closest(".sheet") ? holder.closest(".sheet").querySelector("img") : null;
    if (!picture) return null;
    var share = function (name) { return parseFloat(holder.style.getPropertyValue(name)) / 100; };
    var size = share("--s") * PAPER_WIDTH;
    var box = {
      size: size,
      width: share("--w") * PAPER_WIDTH - size / 2 - 2,
      height: share("--h") * PAPER_WIDTH * Number(picture.getAttribute("height")) / Number(picture.getAttribute("width")) - 2,
      onPicture: window.getComputedStyle(holder).position === "absolute"
    };
    return box.size > 0 && box.width > 0 && box.height > 0 ? box : null;
  }
  function sizeOf(node, words, css, fontSize) {
    var look = window.getComputedStyle(node);
    var probe = document.createElement("div");
    probe.setAttribute("aria-hidden", "true");
    probe.style.cssText = "position:fixed;left:-9999px;top:0;visibility:hidden;border:0;padding:0;margin:0;line-height:1.15;overflow-wrap:break-word;" + css;
    probe.style.fontFamily = look.fontFamily;
    probe.style.fontWeight = look.fontWeight;
    // A typed signature prints in slanted letters, which take another width.
    probe.style.fontStyle = node.closest(".fld.sg") ? "italic" : look.fontStyle;
    probe.style.fontSize = fontSize || look.fontSize;
    probe.textContent = words;
    document.body.appendChild(probe);
    var need = probe.getBoundingClientRect();
    document.body.removeChild(probe);
    return need;
  }
  function overPicture(node, box) {
    var area = node.tagName === "TEXTAREA";
    var need = sizeOf(node, answerOf(node), area ? "white-space:pre-wrap;width:" + box.width + "px" : "white-space:pre;width:max-content", box.size + "px");
    // Browsers round differently on paper; two pixels are less than a letter.
    return area ? need.height > box.height + 1 : need.width > box.width - 2;
  }
  // Lengths in pixels, 96 an inch.
  var UNITS = { px: 1, "in": 96, cm: 96 / 2.54, mm: 96 / 25.4, pt: 96 / 72, pc: 16, em: 16, rem: 16 };
  function pixels(length) {
    var part = /^\s*(-?[\d.]+)([a-z]*)\s*$/i.exec(String(length));
    if (!part) return NaN;
    return Number(part[1]) === 0 ? 0 : Number(part[1]) * (UNITS[part[2].toLowerCase()] || NaN);
  }
  var SHEETS = { a5: [559, 794], a4: [794, 1123], a3: [1123, 1587], letter: [816, 1056], legal: [816, 1344], ledger: [1056, 1632] };
  var BY_VIEW = /\d[sld]?v(w|h|i|b|min|max)\b/;
  // The form's own rules: those that hold for some widths or for print only,
  // the sizes that follow the window, and the paper it asks for.
  function formRules() {
    var found = { media: [], sized: [], paper: [] };
    function walk(rules) {
      Array.prototype.forEach.call(rules || [], function (rule) {
        if (rule.media && rule.media.mediaText) found.media.push(rule.media);
        if (rule.type === 6 && !rule.selectorText) found.paper.push(rule.style);
        else if (rule.style && BY_VIEW.test(rule.style.cssText)) found.sized.push(rule.style);
        if (rule.styleSheet) sheet(rule.styleSheet);
        else if (rule.cssRules && rule.cssRules.length) walk(rule.cssRules);
      });
    }
    function sheet(each) {
      if (each.ownerNode && /^ug-org-form-(kit-style|cut-places|touch-paper)$/.test(each.ownerNode.id)) return;
      if (each.media && each.media.mediaText && found.media.indexOf(each.media) < 0) found.media.push(each.media);
      try { walk(each.cssRules); } catch (error) { /* a sheet from elsewhere cannot be read */ }
    }
    Array.prototype.forEach.call(document.styleSheets, sheet);
    return found;
  }
  var BY_WINDOW = /Apple/.test(navigator.vendor || "");
  // The paper and the margins the form asks for, if any.
  function paperOf(rules) {
    var size = null;
    var sides = {};
    rules.paper.forEach(function (style) {
      var words = String(style.getPropertyValue("size") || "").toLowerCase().split(/\s+/);
      var lengths = words.map(pixels).filter(function (length) { return length > 0; });
      var named = words.map(function (word) { return SHEETS[word]; }).filter(Boolean)[0];
      if (lengths.length) size = [lengths[0], lengths[1] || lengths[0]];
      else if (named) size = named;
      if (words.indexOf("landscape") >= 0) size = (size || [794, 1056]).slice().sort(function (a, b) { return b - a; });
      ["left", "right", "top", "bottom"].forEach(function (side) {
        var margin = pixels(style.getPropertyValue("margin-" + side));
        if (margin >= 0) sides[side] = margin;
      });
    });
    return { size: size, sides: sides };
  }
  // The pages this form can print on: on A4 with wide margins and on Letter
  // with narrow ones, unless the form names its paper. Safari answers width
  // rules by the window even when it prints; the others by the page.
  function paperPages(rules) {
    var size = paperOf(rules).size;
    var sides = paperOf(rules).sides;
    function page(sheet, margin) {
      // In Safari writeRest widens a smaller margin, so the form prints narrower.
      var less = function (side) { return side in sides ? (BY_WINDOW ? Math.max(sides[side], 39) : sides[side]) : margin; };
      return { width: Math.max(200, (size || sheet)[0] - less("left") - less("right")), height: Math.max(200, (size || sheet)[1] - less("top") - less("bottom")) };
    }
    var narrow = page(SHEETS.a4, 48);
    var pages = BY_WINDOW
      ? [{ width: window.innerWidth, height: window.innerHeight, byWindow: true }, { width: root.clientWidth, height: window.innerHeight, byWindow: true }]
      : [narrow, page(SHEETS.letter, 38)];
    pages.forEach(function (each) { each.room = narrow.width; });
    return pages;
  }
  // Does a media query hold on this page? The page answers for its width and
  // height; the browser still answers for everything else.
  function holdsOn(page, query) {
    return window.matchMedia(query.toLowerCase().replace(/\bprint\b/g, "all").replace(/\bscreen\b/g, "speech").replace(/\(([^()]*)\)/g, function (whole, feature) {
      var turned = /^\s*orientation\s*:\s*(portrait|landscape)\s*$/.exec(feature);
      if (turned) return (page.height >= page.width) === (turned[1] === "portrait") ? "(min-width:0)" : "(max-width:0)";
      var parts = feature.replace(/device-/g, "").replace(/^\s*(min|max)-(\w+)\s*:/, function (all, bound, name) { return name + (bound === "min" ? ">=" : "<="); })
        .replace(":", "=").split(/(<=|>=|<|>|=)/);
      var values = parts.filter(function (part, index) { return index % 2 === 0; }).map(function (part) {
        var name = part.trim();
        return name === "width" || name === "height" ? page[name] : pixels(name);
      });
      if (values.length < 2 || values.some(isNaN) || !/width|height/.test(feature)) return whole;
      return values.slice(1).every(function (right, index) {
        var left = values[index];
        var sign = parts[index * 2 + 1];
        return sign === "<=" ? left <= right : sign === ">=" ? left >= right : sign === "<" ? left < right : sign === ">" ? left > right : left === right;
      }) ? "(min-width:0)" : "(max-width:0)";
    })).matches;
  }
  // The rules whose answer on this page is another than on the screen now.
  function flips(page, rules) {
    if (!window.matchMedia) return [];
    return rules.media.map(function (media, index) {
      return { media: media, index: index, holds: holdsOn(page, media.mediaText), now: window.matchMedia(media.mediaText).matches };
    }).filter(function (each) { return each.holds !== each.now; });
  }
  function inPixels(page, css) {
    return css.replace(/(-?[\d.]+)[sld]?v(w|h|i|b|min|max)\b/g, function (all, share, side) {
      var full = side === "w" || side === "i" ? page.width : side === "h" || side === "b" ? page.height : Math[side](page.width, page.height);
      return share * full / 100 + "px";
    });
  }
  // Lays the form out as it prints on this page and measures there. Nothing is
  // painted in between, and the width, the rules and every scroll position
  // are put back at once.
  function onPaper(page, rules, nodes, measure) {
    var style = root.getAttribute("style");
    var at = [window.pageXOffset, window.pageYOffset];
    var held = new Map();
    nodes.forEach(function (node) {
      for (var el = node; el && el !== root && !held.has(el); el = el.parentElement) held.set(el, [el.scrollLeft, el.scrollTop]);
    });
    var undo = [];
    var inline = page.byWindow ? [] : Array.prototype.filter.call(document.querySelectorAll("body [style]"), function (each) { return BY_VIEW.test(each.getAttribute("style")); })
      .map(function (each) { return [each, each.getAttribute("style")]; });
    function change(what, name, value) { undo.push([what, name, what[name]]); what[name] = value; }
    root.setAttribute("data-ug-measuring", "");
    try {
      flips(page, rules).forEach(function (each) { change(each.media, "mediaText", each.holds ? "all" : "not all"); });
      if (!page.byWindow) rules.sized.forEach(function (sized) { change(sized, "cssText", inPixels(page, sized.cssText)); });
      inline.forEach(function (each) { each[0].setAttribute("style", inPixels(page, each[1])); });
      // As one attribute: Chromium leaves an empty style="" behind for the
      // single properties, and a saved file would no longer match its form.
      root.setAttribute("style", (style ? style + ";" : "") + "width:" + page.room + "px!important;min-width:0!important;max-width:none!important");
      measure();
    } finally {
      undo.reverse().forEach(function (each) { each[0][each[1]] = each[2]; });
      inline.forEach(function (each) { each[0].setAttribute("style", each[1]); });
      if (style === null) root.removeAttribute("style");
      else root.setAttribute("style", style);
      root.getBoundingClientRect();
      root.removeAttribute("data-ug-measuring");
    }
    held.forEach(function (was, el) {
      if (el.scrollLeft !== was[0] || el.scrollTop !== was[1]) el.scrollTo({ left: was[0], top: was[1], behavior: "instant" });
    });
    if (window.pageXOffset !== at[0] || window.pageYOffset !== at[1]) window.scrollTo({ left: at[0], top: at[1], behavior: "instant" });
  }
  // A print layout may hide everything and show the form's part again, so only
  // the box's own visibility counts.
  function takesPart(node) {
    if (window.getComputedStyle(node).visibility === "hidden") return false;
    for (var el = node; el && el.nodeType === 1; el = el.parentElement) {
      if (el.hidden || window.getComputedStyle(el).display === "none") return false;
    }
    return true;
  }
  // Where the last words of an answer that fits its box stand.
  function endOf(node, at, look, room, line) {
    if (node.tagName !== "INPUT" && node.tagName !== "TEXTAREA" && node.tagName !== "SELECT") {
      var words = document.createRange();
      words.selectNodeContents(node);
      return words.getBoundingClientRect();
    }
    var size = sizeOf(node, answerOf(node), line ? "white-space:pre;width:max-content" : "white-space:pre-wrap;width:max-content;max-width:" + room + "px;line-height:" + look.lineHeight);
    var top = (parseFloat(look.borderTopWidth) || 0) + (parseFloat(look.paddingTop) || 0);
    // An answer that does not begin at the left ends at the right, or halfway.
    var side = /^(left|start|justify)$/.test(look.textAlign) && look.direction !== "rtl" ? "left" : look.textAlign === "center" ? "center" : "right";
    var from = at.left + (parseFloat(look.borderLeftWidth) || 0) + (parseFloat(look.paddingLeft) || 0);
    var to = at.right - (parseFloat(look.borderRightWidth) || 0) - (parseFloat(look.paddingRight) || 0);
    return {
      right: side === "left" ? from + size.width : side === "center" ? (from + to + size.width) / 2 : to,
      bottom: line ? (at.top + at.bottom + size.height) / 2 : at.top + top + size.height
    };
  }
  function overBox(node, edge) {
    if (!takesPart(node)) return false;
    var look = window.getComputedStyle(node);
    var room = node.clientWidth - (parseFloat(look.paddingLeft) || 0) - (parseFloat(look.paddingRight) || 0);
    var line = node.tagName === "INPUT" || (node.tagName === "SELECT" && !node.multiple && !(node.size > 1));
    var over = node.scrollWidth > node.clientWidth + 1;
    if (node.tagName === "SELECT" && line) over = sizeOf(node, answerOf(node), "white-space:pre;width:max-content").width > room + 1;
    if (over || (!line && node.clientHeight > 0 && node.scrollHeight > node.clientHeight + 1)) return true;
    // The whole box may still be cut off with the end of its answer: by the
    // edge of the paper, or by a container that hides what runs over it.
    var at = node.getBoundingClientRect();
    var end = null;
    // Such a container follows the caret, so its scroll position counts.
    var aside = 0;
    var down = 0;
    function beyond(right, bottom) {
      // Only a side on which the box itself runs over can cut its answer.
      var wide = at.right + aside > right + 1;
      var high = at.bottom + down > bottom + 1;
      if (!wide && !high) return false;
      end = end || endOf(node, at, look, room, line);
      return (wide && end.right + aside > right - 1) || (high && end.bottom + down > bottom + 1);
    }
    if (beyond(edge - window.pageXOffset, Infinity)) return true;
    for (var around = node.parentElement; around && around !== root; around = around.parentElement) {
      // What the body hides is the window's matter, unless the page hides too.
      if (around === document.body && window.getComputedStyle(root).overflowY === "visible") break;
      var hides = window.getComputedStyle(around);
      var all = /paint|strict|content/.test(hides.contain || "");
      var edges = around.getBoundingClientRect();
      aside += around.scrollLeft;
      down += around.scrollTop;
      if (beyond(all || hides.overflowX !== "visible" ? edges.right : Infinity, all || hides.overflowY !== "visible" ? edges.bottom : Infinity)) return true;
    }
    return false;
  }
  function findCuts(nodes) {
    var found = new Map();
    var own = [];
    nodes.forEach(function (node) {
      if (!answerOf(node).trim()) return;
      var box = paperBox(node);
      if (!box) own.push(node);
      else if (overPicture(node, box)) found.set(node, box.onPicture);
    });
    function measure(edge) { own.forEach(function (node) { if (!found.has(node) && overBox(node, edge)) found.set(node, false); }); }
    if (!own.length) return found;
    try {
      var rules = formRules();
      var seen = [];
      paperPages(rules).forEach(function (page) {
        var layout = page.room + ":" + flips(page, rules).map(function (each) { return each.index; }).join();
        if (seen.indexOf(layout) >= 0) return;
        seen.push(layout);
        // Browsers shrink a form that is too wide for the page, up to a point,
        // but cut it at the edge when the form names its paper.
        onPaper(page, rules, own, function () { measure(rules.paper.length ? page.room : page.room * 1.3); });
      });
    } catch (error) { measure(Infinity); }
    return found;
  }
  // Many catalog questions have several ruled lines, and each line is a box
  // whose label names it: "Describe grievance fully (line 2)". They
  // belong together only when all of this is certain: one question in running
  // text, never a list of names, dates or places; the next number; the next
  // line down on the same page, wide, and alone in its row.
  var LINE_NAME = /[\s,;:.(\[\-–—]*(?:\b(?:line|l[ií]nea|rengl[oó]n)|строка)\s*(\d+)(?:\s*(?:of|de)\s*\d+)?[\s)\].:]*$/i;
  var LINE_MORE = /[\s,;:.(\[\-–—]*\b(?:continued|cont|continuaci[oó]n|contin[uú]a)[\s)\].:]*$/i;
  var RUNNING_TEXT = /\b(?:describ|descri[pc]|expla|statement|facts|reasons?\b|why\b|what happened|what took place|what caused|what really|how\b|nature of|issues?\b|grievance|details|remed|relief|settle|resol|adjustment|comments?\b|remarks|response|reply|answer|decision|disposition|summary|complaint|recommend|circumstances|background|situation|assessment|proposal|rationale|motion|narrative|notes\b|testimonio|expli|acuerdo|comentario|motivo|detalle)|qu[eé] pas[oó]|raz[oó]n|c[oó]mo\b|problema|описан|подробност/;
  var LIST_OF = /\b(?:names?|address|e-?mail|phone|telephone|witness(?:es)?(?! statement)|signator|signature|delegates?|present|activit|hono[u]?rs?|awards?|schools?|colleges?|universit|clubs?|grants?|scholarships?|loans?|tooth|codes?|dates?|fees?|amounts?|charges?|cents|dollars|worksheet|items?|numbers?|list|lists|who|whom|involved|titles?|institutions?|employers?|jobs|courses|classes|organizations?|purchases|rates?|hours|months?|years?|equipment|participants?|passengers?|crew|dependents?|medications?|locations?|where|when|nombre|direcci|testigo|firma|fecha|tel[eé]fono)|имя|имена|адрес/;
  function lineOf(node) {
    var name = fieldLabel(node).toLowerCase();
    var numbered = LINE_NAME.exec(name);
    var more = numbered ? null : LINE_MORE.exec(name);
    var question = name.slice(0, numbered ? numbered.index : more ? more.index : name.length).replace(/[\s,;:.()[\]\-–—]+/g, " ").trim();
    return { question: question, number: numbered ? Number(numbered[1]) : 1, next: Boolean(more) };
  }
  // Labels and places never change while a form is open.
  var catalogLines = null;
  function linesUnder(node) {
    if (!catalogLines) {
      catalogLines = [];
      Array.prototype.forEach.call(document.querySelectorAll(".sheet .fld"), function (holder) {
        var place = function (name) { return parseFloat(holder.style.getPropertyValue(name)); };
        var box = holder.querySelector("input,textarea,select");
        var line = { holder: holder, sheet: holder.closest(".sheet"), x: place("--x"), y: place("--y"), w: place("--w"), text: null };
        if (box && box.tagName === "INPUT" && isText(box) && paperBox(box) && !holder.classList.contains("sg") && !box.hasAttribute("data-same") && holder.querySelectorAll("input,textarea,select").length === 1) { line.text = box; line.name = lineOf(box); }
        catalogLines.push(line);
      });
    }
    var at = catalogLines.filter(function (line) { return line.text === node; })[0];
    if (!at || !RUNNING_TEXT.test(at.name.question) || LIST_OF.test(at.name.question)) return [];
    var under = [];
    var number = at.name.number;
    for (var last = at; last;) {
      var from = last;
      last = catalogLines.filter(function (line) {
        return line.text && line.sheet === from.sheet && line.name.question === at.name.question && (line.name.next || line.name.number === number + 1)
          && line.y - from.y > 0.3 && line.y - from.y < 6 && line.w >= 40
          && Math.min(line.x + line.w, from.x + from.w) - Math.max(line.x, from.x) > 0.6 * Math.min(line.w, from.w)
          && !catalogLines.some(function (other) { return other !== line && other.sheet === line.sheet && Math.abs(other.y - line.y) < 0.6; });
      })[0];
      if (last) under.push(last.text);
      number += 1;
    }
    return under;
  }
  // The words that fit this width, up to a gap between two words, and the rest.
  function splitAt(node, words, width, size) {
    var fits = function (end) { return sizeOf(node, words.slice(0, end), "white-space:pre;width:max-content", size + "px").width <= width; };
    // No letter is so narrow that more than these fit; the rest needs no measure.
    var head = words.slice(0, Math.ceil(8 * width / size));
    if (head.length === words.length && fits(words.length)) return [words, ""];
    var most = function (ends) {
      var low = 0;
      for (var high = ends.length; low < high;) {
        var middle = Math.floor((low + high) / 2);
        if (fits(ends[middle])) low = middle + 1; else high = middle;
      }
      return low ? ends[low - 1] : 0;
    };
    var gaps = [];
    head.replace(/\S(?=\s)/g, function (letter, index) { gaps.push(index + 1); return letter; });
    // A word longer than its line is broken between two whole characters, never
    // inside an emoji or a rare letter; nothing is left out.
    var whole = 0;
    var letters = Array.from(head).map(function (letter) { whole += letter.length; return whole; });
    var end = most(gaps) || most(letters) || letters[0];
    return [words.slice(0, end), words.slice(end).replace(/^\s+/, "")];
  }
  // What each line of a too long answer prints, and what is left over for the
  // added page; null when no empty line follows.
  function spread(node) {
    var boxes = [node];
    linesUnder(node).every(function (line) { return !answerOf(line).trim() && boxes.push(line); });
    if (boxes.length < 2) return null;
    var left = answerOf(node).trim();
    var parts = [];
    boxes.forEach(function (box, index) {
      if (!left) return;
      var paper = paperBox(box);
      var split = splitAt(node, left, paper.width - 2, paper.size);
      // The last line keeps room for the number that points to the added page.
      if (split[1] && index === boxes.length - 1) split = splitAt(node, left, paper.width - 2 - 2.8 * paper.size, paper.size);
      parts.push({ holder: box.closest(".fld"), words: split[0] });
      left = split[1];
    });
    return { parts: parts, left: left };
  }
  // The box's own attribute comes back letter for letter, blanks too: a saved
  // file opens for editing only when it equals the organization's form.
  function describe(node, id, on) {
    var own = node.getAttribute("aria-describedby");
    if (on) node.setAttribute("aria-describedby", own === null ? id : own + " " + id);
    else if (own === id) node.removeAttribute("aria-describedby");
    else if (own !== null) node.setAttribute("aria-describedby", own.replace(new RegExp("(^| )" + id + "(?!\\S)"), ""));
  }
  function drop(node) { if (node && node.parentNode) node.parentNode.removeChild(node); }
  // Nothing of this goes into a saved file; it is worked out again on opening.
  function clearCuts(doc) {
    clearMarks(doc);
    doc.documentElement.removeAttribute("data-ug-rest");
    Array.prototype.forEach.call(doc.querySelectorAll("#ug-org-form-cut,#ug-org-form-rest,#ug-org-form-cut-places,#ug-org-form-touch-paper"), drop);
  }
  function clearMarks(doc) {
    Array.prototype.forEach.call(doc.querySelectorAll("[" + CUT + "]"), function (node) {
      describe(node, node.getAttribute(CUT), false);
      node.removeAttribute(CUT);
    });
    Array.prototype.forEach.call(doc.querySelectorAll(".ug-answer-cut,.ug-cut-mark"), drop);
    clearLines(doc);
  }
  function clearLines(doc) {
    Array.prototype.forEach.call(doc.querySelectorAll("[data-ug-lined]"), function (node) { node.removeAttribute("data-ug-lined"); });
    Array.prototype.forEach.call(doc.querySelectorAll(".ug-line-part"), drop);
  }
  var cutCount = 0;
  function markCut(node, cut, onPicture) {
    var id = node.getAttribute(CUT);
    var note = id ? document.getElementById(id) : null;
    if (!cut || !note) {
      if (id) describe(node, id, false);
      node.removeAttribute(CUT);
      drop(note);
      if (id) drop(document.getElementById(id + "-mark"));
      if (!cut) return;
      cutCount += 1;
      note = offPicture(document.createElement("span"));
      note.id = "ug-answer-cut-" + cutCount;
      note.className = "ug-answer-cut";
      // Behind the label that holds the box, so the note never joins its name.
      var after = (node.closest && node.closest("label")) || node;
      if (after.nextElementSibling && after.nextElementSibling.classList.contains("ug-profile-filled")) after = after.nextElementSibling;
      after.parentNode.insertBefore(note, after.nextSibling);
      var mark = offPicture(document.createElement("span"));
      mark.id = note.id + "-mark";
      mark.className = "ug-cut-mark";
      mark.setAttribute("aria-hidden", "true");
      after.parentNode.insertBefore(mark, note.nextSibling);
      node.setAttribute(CUT, note.id);
      describe(node, note.id, true);
    }
    if (onPicture) note.setAttribute("data-ug-no-room", "");
    else note.removeAttribute("data-ug-no-room");
  }
  function boxName(node) { return fieldLabel(node) || String(node.getAttribute("name") || ""); }
  function put(parent, tag, words, className) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    node.textContent = words;
    parent.appendChild(node);
    return node;
  }
  // The added page: the form's name, when it was printed, and every answer
  // that is longer than its box, whole, under the number of its mark and the
  // name of its box. Boxes that hold the same answer under one name share it.
  function writeRest(cut, lines) {
    drop(document.getElementById("ug-org-form-rest"));
    drop(document.getElementById("ug-org-form-cut-places"));
    if (!cut.length) { root.removeAttribute("data-ug-rest"); return; }
    var language = text("lang", "en");
    var rest = offPicture(document.createElement("section"));
    rest.id = "ug-org-form-rest";
    rest.lang = language;
    put(rest, "h2", text("restTitle", "Added page: answers longer than their box"));
    put(rest, "p", document.title, "ug-rest-form");
    var now = new Date();
    var when;
    try {
      // The app's own clock settings; the zone in the short form people know.
      var zone = new Intl.DateTimeFormat("en-US", { timeZoneName: "short" }).formatToParts(now).filter(function (part) { return part.type === "timeZoneName"; })[0].value;
      when = new Intl.DateTimeFormat(copy.clock.locale, copy.clock.options).format(now) + " " + zone;
    } catch (error) { when = now.toString(); }
    put(rest, "p", text("restPrinted", "Printed:") + " " + when);
    put(rest, "p", text("restHelp", "Each number is also in the box on the form."));
    var written = [];
    var places = cut.map(function (node) {
      var id = node.getAttribute(CUT);
      var spreads = lines.get(node);
      var words = spreads ? spreads.left : answerOf(node);
      var name = boxName(node) + (spreads ? " (" + text("restContinued", "continued") + ")" : "");
      var key = name + "\u0000" + words;
      if (written.indexOf(key) < 0) {
        written.push(key);
        var item = put(rest, "div", "", "ug-rest-answer");
        put(item, "h3", ("[" + written.length + "] " + name).trim());
        item.appendChild(document.createTextNode("\n"));
        put(item, "span", words).setAttribute("dir", "auto");
      }
      document.getElementById(id + "-mark").textContent = "[" + (written.indexOf(key) + 1) + "]";
      return paperBox(node) ? "" : "[" + CUT + "=\"" + id + "\"]{anchor-name:--" + id + "}#" + id + "-mark{right:max(2px,calc(anchor(--" + id + " right) + 2px));bottom:calc(anchor(--" + id + " bottom) + 2px)" + (node.tagName === "INPUT" ? ";top:anchor(--" + id + " top);height:max-content;margin-block:auto" : "") + "}";
    });
    var style = document.createElement("style");
    style.id = "ug-org-form-cut-places";
    style.textContent = "@media print{" + places.join("") + "}";
    // Safari knows no margins for one page alone. A form that prints to the
    // edge gets a small margin with its added page there, so that a printer
    // cuts no line of an answer off.
    if (BY_WINDOW) {
      var sides = paperOf(formRules()).sides;
      Object.keys(sides).forEach(function (side) { if (sides[side] < 38) style.textContent += "@page{margin-" + side + ":.4in}"; });
    }
    document.head.appendChild(style);
    // Behind the body, out of reach of the form's own layout.
    root.appendChild(rest);
    root.setAttribute("data-ug-rest", "");
  }
  // Lays each too long answer over the empty lines of its question, says under
  // its box where the rest prints, and puts its number where the rest begins.
  function writeLines(cut) {
    clearLines(document);
    var lines = new Map();
    cut.forEach(function (node) {
      var id = node.getAttribute(CUT);
      var note = document.getElementById(id);
      var mark = document.getElementById(id + "-mark");
      var spreads = spread(node);
      if (spreads) {
        lines.set(node, spreads);
        node.setAttribute("data-ug-lined", "");
        spreads.parts.forEach(function (part) { offPicture(put(part.holder, "span", part.words, "ug-line-part")).setAttribute("aria-hidden", "true"); });
      }
      note.textContent = !spreads ? text("answerCut", "Only part shows here. The whole answer prints on an added page.")
        : spreads.left ? text("answerLinesRest", "Only part shows here. The rest prints on the empty lines under it and on an added page.")
          : text("answerLines", "Only part shows here. The rest prints on the empty lines under it.");
      mark.textContent = "";
      if (spreads && spreads.left) spreads.parts[spreads.parts.length - 1].holder.appendChild(mark);
      else note.parentNode.insertBefore(mark, note.nextSibling);
    });
    return lines;
  }
  // Speaks only when the set of cut boxes changes, never on every letter.
  var cutLabels = [];
  var lineLabels = [];
  function sameNames(one, other) { return one.length === other.length && one.join("\n") === other.join("\n"); }
  function check(nodes) {
    try {
      // A row the form copied brings our mark along: start again with all.
      var ids = Array.prototype.map.call(document.querySelectorAll("[" + CUT + "],.ug-answer-cut"), function (node) { return (node.getAttribute(CUT) || "") + " " + (node.className === "ug-answer-cut" ? node.id : ""); });
      if (ids.some(function (id, index) { return ids.indexOf(id) !== index; })) { clearMarks(document); nodes = answerFields(); }
      var found = findCuts(nodes);
      nodes.forEach(function (node) { markCut(node, found.has(node), found.get(node)); });
      var cut = answerFields().filter(function (node) { return node.hasAttribute(CUT); });
      var lines = writeLines(cut);
      var onLines = function (node) { return lines.has(node) && !lines.get(node).left; };
      var added = cut.filter(function (node) { return !onLines(node); });
      writeRest(added, lines);
      var labels = added.map(boxName);
      var lined = cut.filter(onLines).map(boxName);
      if (sameNames(labels, cutLabels) && sameNames(lined, lineLabels)) return;
      cutLabels = labels;
      lineLabels = lined;
      if (embedded) post({ type: "ug-org-form:answers-cut", labels: labels, lined: lined });
      else showCuts();
    } catch (error) { /* a warning never keeps the form shut, or a letter out */ }
  }
  function showCuts() {
    var line = document.getElementById("ug-org-form-cut");
    if (!line) return;
    line.textContent = [[text("cutStatus", "Prints whole with an added page:"), cutLabels], [text("lineStatus", "Prints whole on the empty lines under it:"), lineLabels]]
      .filter(function (each) { return each[1].length; })
      .map(function (each) { return each[0] + " " + each[1][0] + (each[1].length > 1 ? " " + text("cutMore", "and {n} more").replace("{n}", String(each[1].length - 1)) : ""); })
      .join(". ");
  }
  function checkCuts() { check(answerFields()); }
  function onAnswer(event) {
    var fields = answerFields();
    if (fields.indexOf(event.target) < 0) return;
    // A page may keep boxes with one name in step without an event of their own.
    var same = event.target.getAttribute("data-same");
    check(fields.filter(function (node) {
      return node === event.target || (same && node.getAttribute("data-same") === same);
    }));
  }
  // The page that opens a form says whether it is a catalog form; the form's own
  // markup never does, so an organization's own form prints as it is laid out.
  // An iPhone or iPad prints with margins of its own and a line above and below,
  // whatever the form's paper rules say. A catalog page as wide as the sheet is
  // then too high, and its last line stands alone on a second one. So
  // it prints narrower there: US Letter leaves 1.2 times the width, A4 more.
  function fitTouchPaper() {
    if (copy.catalogForm !== true || !window.CSS || !window.CSS.supports || !window.CSS.supports("-webkit-touch-callout", "none")) return;
    var tallest = Math.max.apply(null, [0].concat(Array.prototype.map.call(document.querySelectorAll(".sheet>img"), function (picture) {
      return Number(picture.getAttribute("height")) / Number(picture.getAttribute("width")) || 0;
    })));
    if (tallest <= 1.2) return;
    var style = document.createElement("style");
    style.id = "ug-org-form-touch-paper";
    style.textContent = "@media print{.sheet{width:" + (120 / tallest).toFixed(1) + "%!important;margin-inline:auto!important}}";
    document.head.appendChild(style);
  }
  window.ugOrgFormSnapshot = snapshot;
  if (embedded && typeof window.html2canvas === "function") {
    // A page-capture PDF builder clones the page into a nested frame, which
    // the opaque-origin sandbox cannot read. Say so instead of failing
    // silently; the saved file runs the organization's builder unchanged.
    window.html2canvas = function () {
      post({ type: "ug-org-form:pdf-unavailable" });
      return Promise.reject(new Error(text("pdfInApp", "Use Print and choose Save as PDF, or save the HTML file and use this button there.")));
    };
  }
  // In a saved file that button works, but its picture ends where a box ends.
  if (!embedded && typeof window.html2canvas === "function") {
    var takePicture = window.html2canvas;
    window.html2canvas = Object.assign(function () {
      if (cutLabels.length || lineLabels.length) setStatus(text("ownPdfCut", "This PDF shows only what fits in each box. For the whole answers, choose Print and then Save as PDF."));
      return takePicture.apply(this, arguments);
    }, takePicture);
  }
  if (embedded) {
    window.addEventListener("message", function (event) {
      if (event.source !== window.parent) return;
      var data = event.data || {};
      if (data.type === "ug-org-form:snapshot") {
        var result = { type: "ug-org-form:snapshot-result", requestId: data.requestId, title: String(document.title || "") };
        try { result.html = snapshot(); } catch (error) { result.error = "snapshot_failed"; }
        post(result);
      } else if (data.type === "ug-org-form:print") {
        window.print();
      } else if (data.type === "ug-org-form:fields") {
        post({ type: "ug-org-form:fields-result", fields: listFields() });
      } else if (data.type === "ug-org-form:autofill") {
        post({ type: "ug-org-form:autofill-result", filled: fillFields(data.fills) });
      }
    });
  }
  function ready() {
    clearCuts(document);
    fitTouchPaper();
    mountActions();
    restoreSignatures();
    Array.prototype.forEach.call(document.querySelectorAll("[" + FILLED + "]"), watchFilled);
    Array.prototype.forEach.call(document.querySelectorAll(".ug-profile-filled"), offPicture);
    checkCuts();
    document.addEventListener("input", onAnswer);
    document.addEventListener("change", onAnswer);
    window.addEventListener("resize", checkCuts);
    // Whatever the form's own scripts did since, or a text area pulled larger.
    window.addEventListener("beforeprint", checkCuts);
    document.addEventListener("reset", function () { setTimeout(checkCuts, 0); });
    if (embedded) post({ type: "ug-org-form:ready", title: String(document.title || "") });
  }
  if (document.readyState === "complete") ready();
  else window.addEventListener("load", ready, { once: true });
})();`;
