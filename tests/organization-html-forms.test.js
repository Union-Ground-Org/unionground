// REQ-UG-ORG-RESOURCE-HTML-FORMS-20261030: blank templates, the kit a
// filled form carries, saved-file reopening and the honest email fallback.
import { JSDOM, VirtualConsole } from "jsdom";
import { describe, expect, it, vi } from "vitest";
import {
  ORG_FORM_FRAME_SANDBOX,
  ORG_FORM_MAX_BYTES,
  ORG_FORM_SAVED_MAX_BYTES,
  OrganizationFormError,
  buildOrganizationFormFrameDocument,
  downloadOrganizationFormHtml,
  htmlByteLength,
  isCompletedOrganizationForm,
  matchSavedOrganizationForm,
  organizationFormFileName,
  prepareBlankOrganizationForm,
  readSavedOrganizationForm,
  sha256Hex,
  shareOrganizationFormHtml,
} from "../src/lib/organizationHtmlForms.js";
import { ORG_FORM_KIT_SOURCE } from "../src/lib/organizationFormKit.js";
import { FILLED_SAMPLE_FORM, OFFICIAL_BUILDER } from "./fixtures/organization-html-form.js";

const parse = (html) => new DOMParser().parseFromString(html, "text/html");
const codeOf = (fn) => {
  try { fn(); } catch (error) { return error instanceof OrganizationFormError ? error.code : error.message; }
  return null;
};

function runDocument(html, setup = () => {}, beforeParse = () => {}) {
  const virtualConsole = new VirtualConsole();
  const errors = [];
  virtualConsole.on("jsdomError", (error) => { if (!/navigation/i.test(error.message)) errors.push(error); });
  const dom = new JSDOM(html, { runScripts: "dangerously", pretendToBeVisual: true, virtualConsole, beforeParse, url: "https://example.invalid/form.html" });
  setup(dom.window);
  const loaded = new Promise((resolve) => dom.window.addEventListener("load", resolve));
  return { dom, window: dom.window, errors, loaded };
}

describe("prepareBlankOrganizationForm", () => {
  const result = prepareBlankOrganizationForm(FILLED_SAMPLE_FORM);
  const doc = parse(result.html);

  it("makes a formerly fixed answer fillable however it was locked", () => {
    // PR 6599: a disabled field or fieldset stayed locked after its value was cleared.
    const locked = prepareBlankOrganizationForm('<form><input id="employer" value="Example agency" disabled><fieldset disabled><input id="unit" value="Unit 9"></fieldset><input id="blank" disabled></form>');
    const out = parse(locked.html);
    expect(out.getElementById("employer").getAttribute("value")).toBe("");
    expect(out.getElementById("employer").hasAttribute("disabled")).toBe(false);
    expect(out.querySelector("fieldset").hasAttribute("disabled")).toBe(false);
    // A field the form disabled on purpose and that held nothing stays as the organization made it.
    expect(out.getElementById("blank").hasAttribute("disabled")).toBe(true);
  });

  it("removes entered values, choices, reset defaults and saved signatures in the markup", () => {
    expect(doc.getElementById("name").getAttribute("value")).toBe("");
    expect(doc.getElementById("name").hasAttribute("data-default")).toBe(false);
    expect(doc.getElementById("unit").getAttribute("value")).toBe("");
    expect(doc.getElementById("unit").hasAttribute("readonly")).toBe(false);
    expect(doc.getElementById("phone").getAttribute("value")).toBe("");
    expect(doc.getElementById("agree").hasAttribute("checked")).toBe(false);
    expect(doc.querySelectorAll("input[name=step][checked]")).toHaveLength(0);
    expect(doc.getElementById("statement").textContent).toBe("");
    expect(doc.getElementById("mirror").getAttribute("value")).toBe("");
    const select = doc.getElementById("dept");
    expect(select.options[0].value).toBe("");
    expect(select.options[0].hasAttribute("selected")).toBe(true);
    expect([...select.options].filter((option) => option.hasAttribute("selected"))).toHaveLength(1);
    expect(doc.getElementById("sig-image").hasAttribute("src")).toBe(false);
    expect(result.html).not.toMatch(/Pat Example|Unit 9|555-0100|An earlier statement|SIGNATURE/);
  });

  it("keeps the official wording, choices, other images and the organization's own scripts", () => {
    expect(doc.querySelector("label[for=name]").textContent).toBe("Grievant name");
    expect([...doc.querySelectorAll("input[name=step]")].map((input) => input.value)).toEqual(["one", "two"]);
    expect(doc.getElementById("emblem").getAttribute("src")).toBe("data:image/png;base64,EMBLEM");
    expect(result.html).toContain(OFFICIAL_BUILDER);
    expect(result.html).toContain("window._sigPads = {");
    expect(result.title).toBe("Example Step One Grievance");
  });

  it("drops earlier export controls and reports cleared fields by name only", () => {
    expect(doc.querySelector(".ug-html-actions")).toBeNull();
    expect(doc.getElementById("ug-html-export")).toBeNull();
    expect(result.removedExportControls).toBe(2);
    expect(result.removedSignatureImages).toBe(1);
    expect(result.fieldCount).toBe(9);
    expect(result.clearedFieldIds).toEqual(["name", "unit", "phone", "agree", "step", "statement", "dept", "mirror"]);
    expect(JSON.stringify(result)).not.toMatch(/"Pat Example"|clearedValues/);
  });

  it("is idempotent and leaves a blank template blank", () => {
    const again = prepareBlankOrganizationForm(result.html);
    expect(again.clearedFieldIds).toEqual([]);
    expect(again.html).toBe(result.html);
  });

  it("refuses files that are not forms, too large, or already completed", () => {
    expect(codeOf(() => prepareBlankOrganizationForm(""))).toBe("not_html");
    expect(codeOf(() => prepareBlankOrganizationForm(null))).toBe("not_html");
    expect(codeOf(() => prepareBlankOrganizationForm("<p>No fields here</p>"))).toBe("no_fields");
    expect(codeOf(() => prepareBlankOrganizationForm(`<input>${"x".repeat(ORG_FORM_MAX_BYTES)}`))).toBe("too_large");
    const completed = FILLED_SAMPLE_FORM.replace('<html lang="en">', '<html lang="en" data-ug-form-instance="completed">');
    expect(codeOf(() => prepareBlankOrganizationForm(completed))).toBe("completed_instance");
    expect(isCompletedOrganizationForm(completed)).toBe(true);
    expect(isCompletedOrganizationForm(FILLED_SAMPLE_FORM)).toBe(false);
    // PR 6599: an earlier-format saved file carries only its signature data.
    const legacy = FILLED_SAMPLE_FORM.replace("</body>", '<script type="application/json" id="ug-saved-signatures">{"padA":{"w":5,"strokes":[]}}</script></body>');
    expect(isCompletedOrganizationForm(legacy)).toBe(true);
    expect(codeOf(() => prepareBlankOrganizationForm(legacy))).toBe("completed_instance");
  });

  // PR 6599 review r4428121064: an answered contenteditable region is an
  // answer like a field and must not survive into the template.
  it("clears and reports editable answer regions, keeping non-editable text", () => {
    const blank = prepareBlankOrganizationForm(`<label for="a">Name</label><input id="a">
      <div id="statement" contenteditable="true"><p>Earlier answer by Pat Example</p></div>
      <div class="notes" contenteditable=""><img src="data:image/png;base64,AAAA"></div>
      <div id="plain" contenteditable="plaintext-only">Old note</div>
      <div id="empty" contenteditable>   </div>
      <div id="fixed" contenteditable="false">Official wording</div>
      <div id="outer" contenteditable="true">Outer <span contenteditable="true">inner answer</span></div>`);
    const doc = parse(blank.html);
    for (const id of ["statement", "plain", "empty", "outer"]) expect(doc.getElementById(id).innerHTML).toBe("");
    expect(doc.querySelector(".notes").innerHTML).toBe("");
    expect(doc.getElementById("fixed").textContent).toBe("Official wording");
    expect(blank.html).not.toMatch(/Pat Example|Old note|inner answer|base64,AAAA/);
    expect(blank.clearedFieldIds).toEqual(["statement", "div-2", "plain", "outer"]);
    expect(blank.fieldCount).toBe(6);
  });

  // PR 6599 review r4428121071: an image with its own id inside a signature
  // container is a signature; the container's name must be inspected.
  it("removes data images inside any signature-named ancestor and keeps other images", () => {
    const blank = prepareBlankOrganizationForm(`<input id="a">
      <div class="signature"><img id="preview" src="data:image/png;base64,SIGNED"></div>
      <section id="m-sig-grievant"><div class="frame"><span><img id="deep" src="data:image/png;base64,DEEP"></span></div></section>
      <div class="box sig2"><img class="pic" src="data:image/png;base64,TOKEN"></div>
      <div class="design-header"><img id="logo" src="data:image/png;base64,LOGO"></div>
      <img id="signature-image" src="data:image/png;base64,OWN">`);
    const doc = parse(blank.html);
    for (const id of ["preview", "deep", "signature-image"]) expect(doc.getElementById(id).hasAttribute("src")).toBe(false);
    expect(doc.querySelector(".pic").hasAttribute("src")).toBe(false);
    expect(doc.getElementById("logo").getAttribute("src")).toBe("data:image/png;base64,LOGO");
    expect(blank.removedSignatureImages).toBe(4);
  });

  it("clears a stray reset default outside a field and keeps multiple selects without a placeholder", () => {
    const blank = prepareBlankOrganizationForm('<div id="box" data-default="Old"></div><select id="multi" multiple><option selected value="a">A</option></select>');
    const blankDoc = parse(blank.html);
    expect(blankDoc.getElementById("box").hasAttribute("data-default")).toBe(false);
    expect(blankDoc.getElementById("multi").options).toHaveLength(1);
    expect(blankDoc.getElementById("multi").options[0].hasAttribute("selected")).toBe(false);
    expect(blank.clearedFieldIds).toEqual(["multi", "box"]);
  });
});

describe("the frame document and the kit", () => {
  const blank = prepareBlankOrganizationForm(FILLED_SAMPLE_FORM).html;

  it("adds the kit once, with its copy, marking the in-app frame", () => {
    const framed = buildOrganizationFormFrameDocument(blank, { copy: { save: "Guardar </script>" } });
    const twice = buildOrganizationFormFrameDocument(framed, { copy: { save: "Save" } });
    const doc = parse(twice);
    expect(doc.documentElement.getAttribute("data-ug-form-frame")).toBe("embedded");
    expect(doc.querySelectorAll("#ug-org-form-kit")).toHaveLength(1);
    expect(doc.querySelectorAll("#ug-org-form-kit-style")).toHaveLength(1);
    expect(JSON.parse(doc.getElementById("ug-org-form-kit-copy").textContent)).toEqual({ save: "Save", clock: { locale: "en-US", options: { dateStyle: "long", timeStyle: "short", hourCycle: "h12" } } });
    expect(framed).not.toContain("Guardar </script>");
    expect(doc.getElementById("ug-org-form-kit").textContent).toBe(ORG_FORM_KIT_SOURCE);
    const standalone = parse(buildOrganizationFormFrameDocument(twice, { embedded: false }));
    expect(standalone.documentElement.hasAttribute("data-ug-form-frame")).toBe(false);
  });

  it("keeps the kit free of template substitutions so its bytes travel unchanged", () => {
    expect(ORG_FORM_KIT_SOURCE).not.toMatch(/`|\$\{/);
    // eslint-disable-next-line no-new-func -- evaluates source extracted from the module under test
    expect(() => new Function(ORG_FORM_KIT_SOURCE)).not.toThrow();
  });

  it("saves a completed, self-contained file that reopens with values and signatures", async () => {
    const first = runDocument(buildOrganizationFormFrameDocument(blank, { embedded: false }));
    await first.loaded;
    const { window } = first;
    window.document.getElementById("name").value = "Sam Sample";
    window.document.getElementById("agree").checked = true;
    window.document.querySelector("input[name=step][value=two]").checked = true;
    window.document.getElementById("statement").value = "What happened <today>";
    window.document.getElementById("dept").value = "review";
    window.__padData = { w: 120, strokes: [[[1, 2], [3, 4]]] };
    window.syncMobileToDesktop = vi.fn();
    const saved = window.ugOrgFormSnapshot();
    expect(window.syncMobileToDesktop).toHaveBeenCalledOnce();
    const savedDoc = parse(saved);
    expect(savedDoc.documentElement.getAttribute("data-ug-form-instance")).toBe("completed");
    expect(savedDoc.getElementById("ug-org-form-actions")).toBeNull();
    expect(savedDoc.getElementById("name").getAttribute("value")).toBe("Sam Sample");
    expect(savedDoc.getElementById("agree").hasAttribute("checked")).toBe(true);
    expect(savedDoc.querySelector("input[name=step][value=two]").hasAttribute("checked")).toBe(true);
    expect(savedDoc.getElementById("statement").textContent).toBe("What happened <today>");
    expect(savedDoc.querySelector("#dept option[value=review]").hasAttribute("selected")).toBe(true);
    expect(saved).toContain(OFFICIAL_BUILDER);
    expect(savedDoc.getElementById("ug-saved-signatures").textContent).not.toContain("<");
    expect(JSON.parse(savedDoc.getElementById("ug-saved-signatures").textContent)).toEqual({
      version: 1, pads: { padA: { w: 120, strokes: [[[1, 2], [3, 4]]] } }, canvases: {},
    });
    expect(readSavedOrganizationForm(saved).title).toBe("Example Step One Grievance");
    expect(codeOf(() => prepareBlankOrganizationForm(saved))).toBe("completed_instance");
    expect(first.errors).toEqual([]);

    const active = await matchSavedOrganizationForm(readSavedOrganizationForm(saved), {
      listOrganizationFormDocuments: async () => [{ id: "one" }],
      getOrganizationFormDocument: async () => ({ html: blank }),
    });
    const reopened = runDocument(buildOrganizationFormFrameDocument(active.html, { embedded: false }));
    await reopened.loaded;
    expect(reopened.window.__restored).toEqual({ w: 120, strokes: [[[1, 2], [3, 4]]] });
    expect(reopened.window.document.getElementById("name").value).toBe("Sam Sample");
    expect(reopened.window.document.getElementById("statement").value).toBe("What happened <today>");
    expect(reopened.window.document.getElementById("dept").value).toBe("review");
    expect(reopened.window.document.getElementById("agree").checked).toBe(true);
    expect(reopened.window.document.querySelectorAll("#ug-org-form-actions button")).toHaveLength(3);
    expect(reopened.errors).toEqual([]);
  });

  it("uses the form's own snapshot builder when it has one and restores plain signature canvases", async () => {
    const own = blank.replace("</body>", '<canvas id="sig-canvas" width="10" height="10"></canvas><script>window._buildSnapshotHTML = function () { return "<!doctype html>\\n" + document.documentElement.outerHTML.replace("Grievant name", "Grievant name (own)"); };</script></body>');
    const run = runDocument(buildOrganizationFormFrameDocument(own, { embedded: false }), (window) => {
      window.HTMLCanvasElement.prototype.toDataURL = () => "data:image/png;base64,DRAWN";
      window.HTMLCanvasElement.prototype.getContext = () => ({ clearRect: vi.fn(), drawImage: vi.fn() });
    });
    await run.loaded;
    run.window.document.getElementById("name").setAttribute("value", "Sam Sample");
    const saved = run.window.ugOrgFormSnapshot();
    expect(parse(saved).querySelector('label[for="name"]').textContent).toBe("Grievant name (own)");
    expect(JSON.parse(parse(saved).getElementById("ug-saved-signatures").textContent).canvases).toEqual({ "sig-canvas": "data:image/png;base64,DRAWN" });
    const api = {
      listOrganizationFormDocuments: async () => [{ id: "one" }],
      getOrganizationFormDocument: async () => ({ html: own }),
    };
    const active = await matchSavedOrganizationForm(readSavedOrganizationForm(saved), api);
    const restored = parse(active.html);
    expect(restored.querySelector('label[for="name"]').textContent).toBe("Grievant name");
    expect(restored.getElementById("name").value).toBe("Sam Sample");
    expect(restored.getElementById("ug-saved-template")).toBeNull();
    const changed = saved.replace("official layout", "different layout");
    expect(await matchSavedOrganizationForm(readSavedOrganizationForm(changed), api)).toBeNull();
  });

  it("does not put omitted or redacted answers back into a custom export", async () => {
    const own = blank.replace("</body>", '<script>window._buildSnapshotHTML = function () { var copy = document.documentElement.cloneNode(true); copy.querySelector("#name").remove(); copy.querySelector("#statement").textContent = "Withheld"; return copy.outerHTML; };</script></body>');
    const run = runDocument(buildOrganizationFormFrameDocument(own, { embedded: false }));
    await run.loaded;
    run.window.document.getElementById("name").value = "Private Name";
    run.window.document.getElementById("statement").value = "Private Statement";
    const saved = run.window.ugOrgFormSnapshot();
    expect(saved).not.toMatch(/Private Name|Private Statement/);
    expect(parse(saved).getElementById("statement").value).toBe("Withheld");
    expect(await matchSavedOrganizationForm(readSavedOrganizationForm(saved), {
      listOrganizationFormDocuments: async () => [{ id: "one" }],
      getOrganizationFormDocument: async () => ({ html: own }),
    })).toBeNull();
  });

  it.each([
    '<div contenteditable="true" id="notes"></div>',
    '<table><tr><td contenteditable="true" id="notes"></td></tr></table>',
  ])("restores paragraphs and emphasis without pasted attributes in %s", async (host) => {
    const own = blank.replace("</form>", host + "</form>");
    const run = runDocument(buildOrganizationFormFrameDocument(own, { embedded: false }));
    await run.loaded;
    run.window.document.getElementById("notes").innerHTML = '<p class="pasted">First <b>answer</b></p><p>Second<br>line</p>';
    const saved = readSavedOrganizationForm(run.window.ugOrgFormSnapshot());
    const active = await matchSavedOrganizationForm(saved, {
      listOrganizationFormDocuments: async () => [{ id: "one" }],
      getOrganizationFormDocument: async () => ({ html: own }),
    });
    expect(parse(active.html).getElementById("notes").innerHTML).toBe("<p>First <b>answer</b></p><p>Second<br>line</p>");
  });

  it("saves and restores signature canvases that have no id", async () => {
    // PR 6599: a marked or classed canvas without an id was dropped.
    const unnamed = blank.replace("</body>", '<canvas width="10" height="10"></canvas><canvas data-ug-signature width="10" height="10"></canvas><canvas class="signature-pad" width="10" height="10"></canvas></body>');
    const drawn = [];
    const setup = (window) => {
      window.HTMLCanvasElement.prototype.toDataURL = function () { return "data:image/png;base64," + (this.className || "MARKED"); };
      window.HTMLCanvasElement.prototype.getContext = function () { const canvas = this; return { clearRect: vi.fn(), drawImage: () => drawn.push(canvas) }; };
      window.Image = class { set src(value) { this.value = value; queueMicrotask(() => this.onload && this.onload()); } };
    };
    const run = runDocument(buildOrganizationFormFrameDocument(unnamed, { embedded: false }), setup);
    await run.loaded;
    const saved = run.window.ugOrgFormSnapshot();
    expect(JSON.parse(parse(saved).getElementById("ug-saved-signatures").textContent).canvases).toEqual({
      "canvas 1": "data:image/png;base64,MARKED", "canvas 2": "data:image/png;base64,signature-pad",
    });
    const reopened = runDocument(saved, setup);
    await reopened.loaded;
    await new Promise((resolve) => setTimeout(resolve, 0));
    const canvases = [...reopened.window.document.querySelectorAll("canvas")];
    expect(drawn).toEqual([canvases[1], canvases[2]]);
    expect(reopened.errors).toEqual([]);
  });

  it("restores a canvas whose literal id looks like a position key to that canvas", async () => {
    // Refs, comment 6539828891: "canvas 1" was read as the second canvas.
    const literal = blank.replace("</body>", '<canvas id="canvas 1" data-ug-signature width="10" height="10"></canvas><canvas width="10" height="10"></canvas></body>');
    const drawn = [];
    const setup = (window) => {
      window.HTMLCanvasElement.prototype.toDataURL = () => "data:image/png;base64,LITERAL";
      window.HTMLCanvasElement.prototype.getContext = function () { const canvas = this; return { clearRect: vi.fn(), drawImage: () => drawn.push(canvas) }; };
      window.Image = class { set src(value) { this.value = value; queueMicrotask(() => this.onload && this.onload()); } };
    };
    const run = runDocument(buildOrganizationFormFrameDocument(literal, { embedded: false }), setup);
    await run.loaded;
    const saved = run.window.ugOrgFormSnapshot();
    expect(JSON.parse(parse(saved).getElementById("ug-saved-signatures").textContent).canvases).toEqual({ "canvas 1": "data:image/png;base64,LITERAL" });
    const reopened = runDocument(saved, setup);
    await reopened.loaded;
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(drawn).toEqual([reopened.window.document.getElementById("canvas 1")]);
    expect(reopened.errors).toEqual([]);
  });

  it("reads the earlier standalone signature format and reports an unreadable one", async () => {
    const legacy = blank.replace("</body>", '<script type="application/json" id="ug-saved-signatures">{"padA":{"w":5,"strokes":[]}}</script></body>');
    const run = runDocument(buildOrganizationFormFrameDocument(legacy, { embedded: false }));
    await run.loaded;
    expect(run.window.__restored).toEqual({ w: 5, strokes: [] });
    const broken = blank.replace("</body>", '<script type="application/json" id="ug-saved-signatures">{not json</script></body>');
    const brokenRun = runDocument(buildOrganizationFormFrameDocument(broken, { embedded: false, copy: { restoreFailed: "Check signatures" } }));
    await brokenRun.loaded;
    expect(brokenRun.window.document.getElementById("ug-org-form-status").textContent).toBe("Check signatures");
  });

  it("standalone Save downloads and Email falls back to a download plus an honest draft", async () => {
    const run = runDocument(buildOrganizationFormFrameDocument(blank, { embedded: false }), (window) => {
      window.URL.createObjectURL = vi.fn(() => "blob:form");
      window.URL.revokeObjectURL = vi.fn();
    });
    await run.loaded;
    const { window } = run;
    const clicks = [];
    window.HTMLAnchorElement.prototype.click = function click() { clicks.push(this.download); };
    const [save, email] = window.document.querySelectorAll("#ug-org-form-actions button");
    save.click();
    expect(clicks).toEqual(["Example-Step-One-Grievance.html"]);
    expect(window.document.getElementById("ug-org-form-status").textContent).toMatch(/^Saved/);
    email.click();
    expect(clicks).toHaveLength(2);
    expect(window.document.getElementById("ug-org-form-status").textContent).toMatch(/Attach the file yourself before sending; nothing was attached or sent/);
  });

  it("standalone Email shares the file where the browser can", async () => {
    const share = vi.fn(() => Promise.resolve());
    const run = runDocument(buildOrganizationFormFrameDocument(blank, { embedded: false }), (window) => {
      Object.defineProperty(window.navigator, "canShare", { value: () => true, configurable: true });
      Object.defineProperty(window.navigator, "share", { value: share, configurable: true });
    });
    await run.loaded;
    run.window.document.querySelectorAll("#ug-org-form-actions button")[1].click();
    await Promise.resolve();
    await Promise.resolve();
    expect(share).toHaveBeenCalledOnce();
    expect(share.mock.calls[0][0].files[0].name).toBe("Example-Step-One-Grievance.html");
    expect(run.window.document.getElementById("ug-org-form-status").textContent).toMatch(/^Shared/);
  });
});

// #15951. jsdom lays nothing out, so a letter counts 10 pixels wide at any
// size and a line 20 high; the paper sizes come from the page's own numbers.
describe("an answer longer than its box", () => {
  const PAGE = `<!doctype html><html><head><title>Example fact sheet</title></head><body><div class="sheet"><img alt="" width="1000" height="1300">
    <div class="fld" style="--x:5%;--y:10%;--w:40%;--h:2%;--s:1.5cqw"><label for="issue">12. Issue(s), line 1</label><input type="text" id="issue" aria-describedby="own"></div>
    <div class="fld" style="--x:5%;--y:20%;--w:40%;--h:5%;--s:1.5cqw"><label for="facts">17. Facts</label><textarea id="facts"></textarea></div>
    <div class="fld" style="--x:5%;--y:30%;--w:5%;--h:2%;--s:1.5cqw"><label for="twin">Issue again</label><input type="text" id="twin" data-same="s1"><input type="text" id="twin2" data-same="s1" aria-label="Copy"></div></div><p id="own">Hint</p></body></html>`;
  const open = async ({ html = PAGE, wide = false, embedded = false, copy = {}, catalogForm, setup = () => {}, beforeParse } = {}) => {
    const run = runDocument(buildOrganizationFormFrameDocument(html, { embedded, copy, catalogForm }), (window) => {
      window.innerWidth = wide ? 1000 : 390;
      window.HTMLDivElement.prototype.getBoundingClientRect = function size() {
        const room = parseFloat(this.style.width) || Infinity;
        return { width: this.textContent.length * 10, height: Math.ceil((this.textContent.length * 10) / room) * 20 };
      };
      setup(window);
    }, beforeParse);
    await run.loaded;
    const { document } = run.window;
    const rest = () => [...document.querySelectorAll("#ug-org-form-rest .ug-rest-answer")].map((item) => item.textContent);
    return { ...run, document, rest, marks: () => [...document.querySelectorAll(".ug-cut-mark")].map((mark) => mark.textContent), line: () => document.getElementById("ug-org-form-cut").textContent, status: () => document.getElementById("ug-org-form-status").textContent, notes: () => [...document.querySelectorAll(".ug-answer-cut")], type(id, value) {
      const node = document.getElementById(id);
      node.value = value;
      node.dispatchEvent(new run.window.Event("input", { bubbles: true }));
      return node;
    } };
  };

  it("says so under the box and in its own line, measured on paper, and takes it back", async () => {
    const form = await open();
    // 40% of 813 pixels, less the inset: 316 pixels, so 31 letters print.
    form.type("issue", "x".repeat(31));
    expect([form.notes().length, form.line()]).toEqual([0, ""]);
    const issue = form.type("issue", "x".repeat(32));
    expect(form.notes().map((note) => note.textContent)).toEqual(["Only part shows here. The whole answer prints on an added page."]);
    expect(issue.nextElementSibling).toBe(form.notes()[0]);
    expect(issue.getAttribute("aria-describedby")).toBe(`own ${form.notes()[0].id}`);
    expect(form.line()).toBe("Prints whole with an added page: 12. Issue(s), line 1");
    expect(form.document.getElementById("ug-org-form-cut")).toMatchObject({ role: "status", previousElementSibling: form.document.getElementById("ug-org-form-actions") });
    // Two lines of 31 letters fit the area's 50 pixels, three do not.
    form.type("facts", "x".repeat(62));
    expect(form.notes()).toHaveLength(1);
    form.type("facts", "x".repeat(64));
    expect(form.line()).toBe("Prints whole with an added page: 12. Issue(s), line 1 and 1 more");
    // The added page: behind the body, each answer whole under its box's name.
    expect(form.document.getElementById("ug-org-form-rest").parentNode).toBe(form.document.documentElement);
    expect(form.document.getElementById("ug-org-form-rest").textContent).toMatch(/^Added page: answers longer than their boxExample fact sheetPrinted: \w+ \d+, \d{4} at \d{1,2}:\d\d\s[AP]M [A-Z0-9+:-]+Each number is also in the box on the form\./);
    expect(form.rest()).toEqual([`[1] 12. Issue(s), line 1\n${"x".repeat(32)}`, `[2] 17. Facts\n${"x".repeat(64)}`]);
    expect(form.marks()).toEqual(["[1]", "[2]"]);
    form.type("facts", "");
    form.type("issue", "short");
    expect([form.notes().length, form.line(), issue.getAttribute("aria-describedby")]).toEqual([0, "", "own"]);
    expect(form.document.querySelectorAll("[data-ug-answer-cut],.ug-cut-mark,#ug-org-form-rest,#ug-org-form-cut-places")).toHaveLength(0);
    expect(form.document.documentElement.hasAttribute("data-ug-rest")).toBe(false);
    expect(form.errors).toEqual([]);
  });

  it("keeps the note for a screen reader where the boxes lie on the page, and checks a box kept in step", async () => {
    const form = await open({ setup: (window) => {
      const real = window.getComputedStyle.bind(window);
      window.getComputedStyle = (node) => (node.classList?.contains("fld") ? { position: "absolute" } : real(node));
    } });
    form.document.getElementById("twin2").value = "a longer answer";
    form.type("twin", "a longer answer");
    expect(form.notes().map((note) => note.hasAttribute("data-ug-no-room"))).toEqual([true, true]);
    expect(form.line()).toBe("Prints whole with an added page: Issue again and 1 more");
  });

  // #16052: a letter counts 10 pixels; 40% of the page holds 31 of them.
  const linedPage = (labels, { x = 5, w = 40, step = 3, extra = "", attribute = "" } = {}) => `<!doctype html><html><head><title>Report</title></head><body><div class="sheet"><img alt="" width="1000" height="1300">${labels.map((label, index) => `
    <div class="fld" style="--x:${x}%;--y:${10 + index * step}%;--w:${w}%;--h:2%;--s:1.5cqw"><label for="l${index}">${label}</label><input type="text" id="l${index}"${attribute}></div>`).join("")}${extra}</div></body></html>`;
  const partsOf = (form) => [...form.document.querySelectorAll(".ug-line-part")].map((part) => `${part.parentNode.querySelector("input").id}: ${part.textContent}`);
  const STORY = ["Describe grievance fully", "Describe grievance fully (line 2)", "Describe grievance fully (line 3)"];

  it("goes on in the empty lines of the same question, and only the rest needs the added page", async () => {
    const form = await open({ html: linedPage(STORY) });
    const first = form.type("l0", "one two three four five six seven eight nine ten");
    expect(partsOf(form)).toEqual(["l0: one two three four five six", "l1: seven eight nine ten"]);
    expect(form.rest()).toEqual([]);
    expect(form.document.getElementById("ug-org-form-rest")).toBeNull();
    expect(form.marks()).toEqual([""]);
    expect(form.line()).toBe("Prints whole on the empty lines under it: Describe grievance fully");
    expect(form.notes()[0].textContent).toBe("Only part shows here. The rest prints on the empty lines under it.");
    // What was typed stays in its own box.
    expect([first.value, form.document.getElementById("l1").value]).toEqual(["one two three four five six seven eight nine ten", ""]);
    // More than three lines: the last one keeps room for the number.
    form.type("l0", "one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen");
    expect(partsOf(form)).toEqual(["l0: one two three four five six", "l1: seven eight nine ten eleven", "l2: twelve thirteen fourteen"]);
    expect(form.rest()).toEqual(["[1] Describe grievance fully (continued)\nfifteen sixteen seventeen"]);
    expect(form.document.querySelector(".ug-cut-mark").parentNode.querySelector("input").id).toBe("l2");
    expect(form.line()).toBe("Prints whole with an added page: Describe grievance fully");
    // A line of one's own is never written over.
    form.type("l1", "My own words");
    expect(partsOf(form)).toEqual([]);
    expect(form.rest()).toEqual([`[1] Describe grievance fully\n${first.value}`]);
    expect(form.document.querySelector(".ug-cut-mark").parentNode.querySelector("input").id).toBe("l0");
    form.type("l1", "");
    form.type("l0", "short");
    expect([partsOf(form), form.line(), form.document.querySelectorAll("[data-ug-lined],.ug-line-part").length]).toEqual([[], "", 0]);
    expect(form.errors).toEqual([]);
  });

  it("breaks a word that is longer than its line, and loses no letter", async () => {
    const form = await open({ html: linedPage(STORY) });
    form.type("l0", "x".repeat(100));
    expect(partsOf(form).map((part) => part.length - 4)).toEqual([31, 31, 28]);
    expect(form.rest()).toEqual([`[1] Describe grievance fully (continued)\n${"x".repeat(10)}`]);
    // An emoji is two code units: it goes to one line or the other, whole.
    const faces = "\u{1F600}".repeat(50);
    form.type("l0", faces);
    const drawn = [...form.document.querySelectorAll(".ug-line-part")].map((part) => part.textContent);
    expect(drawn.map((part) => part.length)).toEqual([30, 30, 28]);
    expect(drawn.join("") + form.rest()[0].split("\n")[1]).toBe(faces);
  });

  it.each([
    ["a list of names", ["Names of witnesses", "Names of witnesses (line 2)"]],
    ["people who signed", ["Signatory, line 1", "Signatory, line 2"]],
    ["an address", ["Home address", "Home address (line 2)"]],
    ["a question the rule does not know", ["School activities, line 1", "School activities, line 2"]],
    ["lines whose labels do not name them", ["Remedy", "Remedy"]],
    ["a line that is missing between", ["Remedy, line 1", "Remedy, line 3"]],
    ["another question", ["Remedy, line 1", "Comments, line 2"]],
    ["lines far apart", ["Remedy, line 1", "Remedy, line 2"], { step: 8 }],
    ["narrow lines", ["Remedy, line 1", "Remedy, line 2"], { w: 30 }],
    ["a row of a table", ["Remedy, line 1", "Remedy, line 2"], { extra: '<div class="fld" style="--x:60%;--y:13%;--w:20%;--h:2%;--s:1.5cqw"><label for="d">Date, line 2</label><input type="text" id="d"></div>' }],
  ])("leaves %s as it is", async (name, labels, options) => {
    const form = await open({ html: linedPage(labels, options) });
    form.type("l0", "one two three four five six seven eight nine ten");
    expect(partsOf(form)).toEqual([]);
    expect(form.rest()).toHaveLength(1);
  });

  it.each([
    [["17. Facts, line 1", "17. Facts, line 2"]],
    [["Remedy sought", "Remedy sought (continued)"]],
    [["Qué pasó", "Qué pasó (línea 2)"]],
    [["Описание вопроса", "Описание вопроса, строка 2"]],
  ])("knows the lines of one question by %j", async (labels) => {
    const form = await open({ html: linedPage(labels) });
    form.type("l0", "one two three four five six seven eight nine ten");
    expect(partsOf(form)).toEqual(["l0: one two three four five six", "l1: seven eight nine ten"]);
  });

  it("keeps the lines out of the saved file, and draws them again when it opens", async () => {
    const form = await open({ html: linedPage(STORY), copy: { lang: "es", answerLines: "El resto va abajo." } });
    form.type("l0", "one two three four five six seven eight nine ten");
    expect(form.notes()[0].textContent).toBe("El resto va abajo.");
    const saved = form.window.ugOrgFormSnapshot();
    expect(saved).not.toMatch(/class="ug-line-part"|<input[^>]*data-ug-lined/);
    const again = await open({ html: saved.replace(' data-ug-form-instance="completed"', "") });
    expect(partsOf(again)).toEqual(partsOf(form));
  });

  it("measures a typed signature in the slanted letters it prints in", async () => {
    const styles = [];
    const form = await open({ html: PAGE.replace('class="fld" style="--x:5%;--y:10%', 'class="fld sg" style="--x:5%;--y:10%'), setup: (window) => {
      const size = window.HTMLDivElement.prototype.getBoundingClientRect;
      window.HTMLDivElement.prototype.getBoundingClientRect = function seen() { styles.push(this.style.fontStyle); return size.call(this); };
    } });
    form.type("issue", "Sam Example");
    form.type("facts", "On Monday");
    expect(styles[0]).toBe("italic");
    expect(styles.at(-1)).not.toBe("italic");
  });

  it("tells the app the names, never the answers, and keeps the notes out of the saved file", async () => {
    const sent = [];
    const form = await open({ embedded: true, copy: { lang: "es", restPrinted: "Impreso:", answerCut: "Aquí solo se ve una parte." }, beforeParse: (window) => {
      Object.defineProperty(window, "parent", { value: { postMessage: (message) => sent.push(message) }, configurable: true });
    } });
    form.type("issue", "x".repeat(40));
    form.type("issue", "x".repeat(41));
    form.type("issue", "x");
    expect(sent.filter((message) => message.type === "ug-org-form:answers-cut")).toEqual([
      { type: "ug-org-form:answers-cut", labels: ["12. Issue(s), line 1"], lined: [] }, { type: "ug-org-form:answers-cut", labels: [], lined: [] },
    ]);
    form.type("issue", "y".repeat(40));
    expect(form.notes()[0].textContent).toBe("Aquí solo se ve una parte.");
    // The app's own Spanish clock, twelve hours, and the zone in its short form.
    expect(form.document.getElementById("ug-org-form-rest").textContent).toMatch(/Impreso: \d+ de \p{L}+ de \d{4}(?:,| a las) \d{1,2}:\d\d\s[ap]\.\sm\. [A-Z0-9+:-]+Each/u);
    const saved = form.window.ugOrgFormSnapshot();
    expect(saved).toContain("y".repeat(40));
    expect(form.rest()).toEqual([`[1] 12. Issue(s), line 1\n${"y".repeat(40)}`]);
    expect(saved).not.toMatch(/class="ug-(answer-cut|cut-mark)"|data-ug-answer-cut=|id="ug-org-form-(cut|rest|cut-places)"|<html[^>]*data-ug-rest/);
    expect(parse(saved).getElementById("issue").getAttribute("aria-describedby")).toBe("own");
    // Opened again on its own, the file says it again.
    const again = await open({ html: saved.replace(' data-ug-form-instance="completed"', "") });
    expect(again.notes()).toHaveLength(1);
    expect(again.line()).toContain("12. Issue(s), line 1");
    expect(again.rest()).toEqual(form.rest());
    // Print, Save HTML and Email HTML stay free, and "Saved" leaves the line alone.
    const buttons = [...again.document.querySelectorAll("#ug-org-form-actions button")];
    expect(buttons.map((button) => [button.textContent, button.disabled])).toEqual([["Save HTML", false], ["Email HTML", false], ["Print", false]]);
    again.window.URL.createObjectURL = () => "blob:x";
    again.window.URL.revokeObjectURL = () => {};
    buttons[0].click();
    expect(again.status()).toContain("Saved.");
    expect(again.line()).toContain("12. Issue(s), line 1");
  });

  it("measures an organization's own form at the width of the printed page, whatever the window", async () => {
    const page = (style = "") => `<!doctype html><html><head><style>${style}</style></head><body><label>Reason <input type='text' id='reason'></label></body></html>`;
    // A box as wide as the page allows: 100 pixels on paper, half on a phone.
    const flowing = (window) => {
      Object.defineProperty(window.HTMLInputElement.prototype, "scrollWidth", { get() { return this.value.length * 10; } });
      Object.defineProperty(window.HTMLInputElement.prototype, "clientWidth", { get() { return this.ownerDocument.documentElement.style.width === "698px" ? 100 : 50; } });
    };
    for (const wide of [true, false]) {
      const form = await open({ html: page(), wide, setup: flowing });
      form.type("reason", "ten letter");
      expect(form.notes()).toHaveLength(0);
      form.type("reason", "eleven let.");
      expect(form.line()).toBe("Prints whole with an added page: Reason");
      expect(form.document.documentElement.hasAttribute("style")).toBe(false);
    }
  });

  // A box is 60 pixels wide where the named rule holds, else 100. The window's
  // own answers come from a small matchMedia: widths, and screen or all.
  const by = (vendor) => (window) => Object.defineProperty(window.navigator, "vendor", { configurable: true, get: () => vendor });
  const ruled = ({ width, rule = 0 }) => (window) => {
    window.innerWidth = width;
    window.matchMedia = (query) => ({ matches: query.split(",").some((one) => {
      const type = /^\s*(not\s+)?(?:only\s+)?(all|screen|print|speech)\b/.exec(one);
      const typed = type ? ["all", "screen"].includes(type[2]) : true;
      const widths = [...one.matchAll(/(min|max)-width:\s*(\d+)/g)].every(([, side, at]) => (side === "min" ? width >= at : width <= at));
      return type?.[1] ? !(typed && widths) : typed && widths;
    }) });
    boxes({ clientWidth() {
      return window.matchMedia(this.ownerDocument.styleSheets[0].cssRules[rule].media.mediaText).matches ? 60 : 100;
    } })(window);
  };
  const ownForm = (style) => `<!doctype html><html><head><style>${style}</style></head><body><label>Reason <input type='text' id='reason'></label></body></html>`;

  it.each([
    ["a desk rule that does not hold on paper", "@media (min-width: 768px) { input { width: 60px } }", 1280, false],
    ["a phone rule that does not hold on paper", "@media (max-width: 600px) { input { width: 60px } }", 390, false],
    ["a phone rule that holds on paper too", "@media (max-width: 767px) { input { width: 60px } }", 1280, true],
    ["a rule for print", "@media print { input { width: 60px } }", 390, true],
    ["a rule for the screen only", "@media screen { input { width: 60px } }", 1280, false],
    ["a rule for print and a width", "@media print and (max-width: 50em) { input { width: 60px } }", 1280, true],
    ["a range", "@media (400px <= width < 740px) { input { width: 60px } }", 1280, true],
    ["a rule only one usual paper answers", "@media (min-width: 720px) { input { width: 60px } }", 390, true],
    ["paper lying on its side", "@page { size: letter landscape; margin: 0.5in } @media (min-width: 900px) { input { width: 60px } }", 390, true, 1],
  ])("answers the form's own rules as the printed page does: %s", async (name, style, width, narrow, rule = 0) => {
    const form = await open({ html: ownForm(style), setup: ruled({ width, rule }), beforeParse: by("Google Inc.") });
    const media = form.document.styleSheets[0].cssRules[rule].media;
    const before = media.mediaText;
    form.type("reason", "eight ch");
    expect(form.rest()).toEqual(narrow ? ["[1] Reason\neight ch"] : []);
    form.type("reason", "far too long");
    expect(form.rest()).toEqual(["[1] Reason\nfar too long"]);
    expect(media.mediaText).toBe(before);
    expect(form.document.documentElement.hasAttribute("style")).toBe(false);
    expect(form.errors).toEqual([]);
  });

  it("asks the window in Safari, which prints by it, and gives an added page there a margin", async () => {
    const style = "@page { margin: 0 } @media (min-width: 768px) { input { width: 60px } }";
    const places = (form) => form.document.getElementById("ug-org-form-cut-places").textContent;
    const safari = await open({ html: ownForm(style), setup: ruled({ width: 1280, rule: 1 }), beforeParse: by("Apple Computer, Inc.") });
    safari.type("reason", "eight ch");
    expect(safari.rest()).toHaveLength(1);
    expect(places(safari)).toContain("@page{margin-left:.4in}");
    const other = await open({ html: ownForm(style), setup: ruled({ width: 390, rule: 1 }), beforeParse: by("Google Inc.") });
    other.type("reason", "far too long");
    expect(places(other)).not.toContain("@page");
  });

  // #16052: seen in the print window of an iPhone 18 Pro, iOS 27.0. The bare form made two pages, at 94 percent too; at 92 one.
  it("prints a catalog page narrow enough for the paper an iPhone leaves, and as wide as before elsewhere", async () => {
    const page = (...sizes) => `<!doctype html><html><head><style>@media print{.sheet{width:99.6%}}</style></head><body>${sizes.map(([width, height]) => `<div class="sheet"><img alt="" width="${width}" height="${height}"></div>`).join("")}</body></html>`;
    const on = (phone) => (window) => { window.CSS = { supports: (name) => phone && name === "-webkit-touch-callout" }; };
    const paper = (form) => form.document.getElementById("ug-org-form-touch-paper")?.textContent ?? null;
    const catalog = (html, phone = true) => open({ html, catalogForm: true, beforeParse: on(phone) });
    const letter = await catalog(page([1100, 1443]));
    expect(paper(letter)).toBe("@media print{.sheet{width:91.5%!important;margin-inline:auto!important}}");
    expect(letter.window.ugOrgFormSnapshot()).not.toContain('<style id="ug-org-form-touch-paper"');
    // The highest page of a form sets the width of all.
    expect(paper(await catalog(page([1100, 850], [1000, 1500])))).toContain("width:80.0%");
    expect(paper(await catalog(page([1100, 850])))).toBeNull();
    expect(paper(await catalog(page([1100, 1443]), false))).toBeNull();
    expect(paper(await catalog(page()))).toBeNull();
    // An organization's own form of the same shape prints as it was laid out, also one that calls itself a catalog form.
    const own = page([1100, 1443]);
    const claims = own.replace("</body>", '<script type="application/json" id="ug-org-form-kit-copy">{"catalogForm":true}</script></body>');
    for (const html of [own, claims, letter.window.ugOrgFormSnapshot()]) expect(paper(await open({ html, beforeParse: on(true) }))).toBeNull();
  });

  // Findings of the review of #15999: an organization's own form in invented pages.
  const boxes = ({ scrollWidth, clientWidth }) => (window) => {
    Object.defineProperty(window.HTMLInputElement.prototype, "scrollWidth", { configurable: true, get: scrollWidth ?? function needs() { return this.value.length * 10; } });
    Object.defineProperty(window.HTMLInputElement.prototype, "clientWidth", { configurable: true, get: clientWidth ?? (() => 100) });
    Object.defineProperty(window.HTMLTextAreaElement.prototype, "scrollHeight", { configurable: true, get() { return this.value.length; } });
    Object.defineProperty(window.HTMLTextAreaElement.prototype, "clientHeight", { configurable: true, get: () => 20 });
  };

  it("names a box by its label's words, never by the answer a label holds", async () => {
    const answer = "Pat Example shouted at me on Monday";
    const first = await open({ html: "<!doctype html><html><body><label>What happened <textarea id='t'></textarea></label></body></html>", setup: boxes({}) });
    first.type("t", answer);
    expect(first.line()).toBe("Prints whole with an added page: What happened");
    const sent = [];
    await open({ html: first.window.ugOrgFormSnapshot().replace(' data-ug-form-instance="completed"', ""), embedded: true, setup: boxes({}), beforeParse: (window) => {
      Object.defineProperty(window, "parent", { value: { postMessage: (message) => sent.push(message) }, configurable: true });
    } });
    expect(sent.filter((message) => message.type === "ug-org-form:answers-cut")).toEqual([{ type: "ug-org-form:answers-cut", labels: ["What happened"], lined: [] }]);
    expect(JSON.stringify(sent)).not.toContain("Pat Example");
  });

  it("checks a choice and an editable box too, once for one answer under one name", async () => {
    const form = await open({ html: `<!doctype html><html><body><select id="unit" aria-label="Unit"><option value="">Choose one of these</option><option>Night</option><option>A department with a long name</option></select>
      <div contenteditable="true" id="remedy" aria-label="Remedy"></div><input id="a1" aria-label="Reason"><input id="a2" aria-label="Reason"><input type="password" id="secret" aria-label="Secret"></body></html>`, setup: (window) => {
      boxes({})(window);
      for (const [proto, room] of [[window.HTMLSelectElement.prototype, 100], [window.HTMLDivElement.prototype, 50]]) {
        Object.defineProperty(proto, "clientWidth", { configurable: true, get: () => room });
        Object.defineProperty(proto, "clientHeight", { configurable: true, get: () => 20 });
        Object.defineProperty(proto, "scrollHeight", { configurable: true, get() { return this.textContent.length; } });
      }
    } });
    form.type("unit", "Night");
    expect(form.rest()).toEqual([]);
    form.type("unit", "A department with a long name");
    const remedy = form.document.getElementById("remedy");
    remedy.textContent = "Make the member whole for every lost hour";
    remedy.dispatchEvent(new form.window.Event("input", { bubbles: true }));
    form.type("a1", "the same long answer");
    form.type("a2", "the same long answer");
    form.type("secret", "never on any page at all");
    expect(form.rest()).toEqual(["[1] Unit\nA department with a long name", "[2] Remedy\nMake the member whole for every lost hour", "[3] Reason\nthe same long answer"]);
    expect(form.marks()).toEqual(["[1]", "[2]", "[3]", "[3]"]);
  });

  it("keeps its own words out of the picture a form's PDF button takes, and says what that PDF lacks", async () => {
    const calls = [];
    const form = await open({ html: "<!doctype html><html><body><script>window.html2canvas = function () { window.taken(arguments); return Promise.resolve('picture'); };</script><label for='a'>Reason</label><input type='text' id='a'></body></html>", setup: (window) => { window.taken = (args) => calls.push([...args]); boxes({})(window); } });
    form.type("a", "short");
    await form.window.html2canvas("page", { scale: 2 });
    expect(form.status()).toBe("");
    form.type("a", "far too long");
    await expect(form.window.html2canvas("page", { scale: 2 })).resolves.toBe("picture");
    expect(calls).toEqual([["page", { scale: 2 }], ["page", { scale: 2 }]]);
    expect(form.status()).toBe("This PDF shows only what fits in each box. For the whole answers, choose Print and then Save as PDF.");
    for (const node of form.document.querySelectorAll("#ug-org-form-actions,#ug-org-form-cut,.ug-answer-cut,.ug-cut-mark,#ug-org-form-rest")) expect(node.hasAttribute("data-html2canvas-ignore")).toBe(true);
  });

  it("looks again before printing, whatever the form's own script wrote since", async () => {
    const form = await open({ html: "<!doctype html><html><body><label for='a'>Reason</label><input type='text' id='a'></body></html>", setup: boxes({}) });
    form.document.getElementById("a").value = "written by a script";
    form.window.dispatchEvent(new form.window.Event("beforeprint"));
    expect(form.rest()).toEqual(["[1] Reason\nwritten by a script"]);
  });

  it("measures without its own note, takes the warning back when the answer fits, and after Clear", async () => {
    // The note stands beside the box and takes half of its room while it shows.
    const form = await open({ html: "<!doctype html><html><body><form><label for='a'>Reason</label><input type='text' id='a'></form></body></html>", setup: boxes({ clientWidth() {
      const note = this.ownerDocument.querySelector(".ug-answer-cut");
      return note && this.ownerDocument.defaultView.getComputedStyle(note).display !== "none" ? 50 : 100;
    } }) });
    form.type("a", "eight ch");
    expect(form.line()).toBe("");
    form.type("a", "far too long");
    expect(form.line()).toBe("Prints whole with an added page: Reason");
    form.type("a", "eight ch");
    expect(form.line()).toBe("");
    form.type("a", "far too long");
    form.document.querySelector("form").reset();
    await new Promise((resolve) => { setTimeout(resolve, 5); });
    expect([form.line(), form.notes().length]).toEqual(["", 0]);
  });

  it("puts every scroll position back at once, also of a container and of a page that scrolls smoothly", async () => {
    const moves = [];
    const form = await open({ html: "<!doctype html><html><body><div id='side'><label for='a'>Reason</label><input type='text' id='a'></div></body></html>", setup: (window) => {
      let top = 3804;
      Object.defineProperty(window, "pageYOffset", { configurable: true, get: () => top });
      window.scrollTo = (to) => { moves.push(["page", to.behavior]); top = to.top; };
      window.Element.prototype.scrollTo = function scrollTo(to) { moves.push([this.id, to.behavior]); this.scrollLeft = to.left; this.scrollTop = to.top; };
      // The wider page leaves less to scroll, so the browser moves both.
      boxes({ scrollWidth() { window.document.getElementById("side").scrollLeft = 52; top = 1908; return this.value.length * 10; } })(window);
    } });
    const side = form.document.getElementById("side");
    side.scrollLeft = 300;
    form.type("a", "x");
    expect([side.scrollLeft, form.window.pageYOffset]).toEqual([300, 3804]);
    expect(moves).toEqual([["side", "instant"], ["page", "instant"]]);
    expect(form.document.documentElement.hasAttribute("data-ug-measuring")).toBe(false);
  });
});

describe("saved files and sharing in the app", () => {
  // PR 6599 review r4428121073: a completed file may be larger than any
  // template; it reopens under its own allowance.
  it("reopens a saved form larger than the template limit and stops at the saved allowance", () => {
    const blank = prepareBlankOrganizationForm(`<title>Big</title><input id="a"><!-- ${"x".repeat(ORG_FORM_MAX_BYTES - 200)} -->`).html;
    expect(htmlByteLength(blank)).toBeLessThanOrEqual(ORG_FORM_MAX_BYTES);
    const framed = buildOrganizationFormFrameDocument(blank, { embedded: false });
    const saved = framed.replace("<html", '<html data-ug-form-instance="completed"').replace("</body>", '<script type="application/json" id="ug-saved-signatures">{"version":1,"pads":{},"canvases":{}}</script></body>');
    expect(htmlByteLength(saved)).toBeGreaterThan(ORG_FORM_MAX_BYTES);
    expect(readSavedOrganizationForm(saved).title).toBe("Big");
    expect(isCompletedOrganizationForm(saved)).toBe(true);
    expect(() => buildOrganizationFormFrameDocument(saved)).not.toThrow();
    expect(codeOf(() => readSavedOrganizationForm(`<html data-ug-form-instance="completed"><input>${"x".repeat(ORG_FORM_SAVED_MAX_BYTES)}</html>`))).toBe("saved_too_large");
  });

  it("only continues completed organization forms", () => {
    expect(codeOf(() => readSavedOrganizationForm(FILLED_SAMPLE_FORM))).toBe("not_saved_form");
    expect(codeOf(() => readSavedOrganizationForm('<html data-ug-form-instance="completed"><p>x</p></html>'))).toBe("no_fields");
  });

  it("names files safely and measures bytes", async () => {
    expect(organizationFormFileName("Step 1: Grievance / Report")).toBe("Step-1-Grievance-Report.html");
    expect(organizationFormFileName("")).toBe("form.html");
    expect(htmlByteLength("é")).toBe(2);
    expect(await sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    expect(await sha256Hex("abc", null)).toBeNull();
  });

  function fakeDocument() {
    const links = [];
    const doc = {
      body: { appendChild: vi.fn() },
      createElement: vi.fn(() => {
        const link = { click: vi.fn(), remove: vi.fn() };
        links.push(link);
        return link;
      }),
    };
    return { doc, links, urls: { createObjectURL: vi.fn(() => "blob:x"), revokeObjectURL: vi.fn() } };
  }

  it("downloads the HTML file", () => {
    const { doc, links, urls } = fakeDocument();
    const { name, file } = downloadOrganizationFormHtml("<html></html>", "My Form", { doc, urls });
    expect(name).toBe("My-Form.html");
    expect(file.type).toBe("text/html");
    expect(links[0]).toMatchObject({ download: "My-Form.html", href: "blob:x" });
    expect(links[0].click).toHaveBeenCalledOnce();
  });

  it("shares, reports a cancel, and falls back without claiming a send", async () => {
    const { doc, links, urls } = fakeDocument();
    const shared = await shareOrganizationFormHtml("<html></html>", "My Form", { doc, urls, nav: { canShare: () => true, share: vi.fn(() => Promise.resolve()) } });
    expect(shared).toEqual({ outcome: "shared", name: "My-Form.html" });
    const abort = Object.assign(new Error("cancel"), { name: "AbortError" });
    const cancelled = await shareOrganizationFormHtml("<html></html>", "My Form", { doc, urls, nav: { canShare: () => true, share: vi.fn(() => Promise.reject(abort)) } });
    expect(cancelled.outcome).toBe("cancelled");
    expect(links).toHaveLength(0);
    const refused = Object.assign(new Error("no activation"), { name: "NotAllowedError" });
    const fallback = await shareOrganizationFormHtml("<html></html>", "My Form", { doc, urls, draftBody: "Attach:", nav: { canShare: () => true, share: vi.fn(() => Promise.reject(refused)) } });
    expect(fallback.outcome).toBe("downloaded_with_draft");
    expect(links[0].download).toBe("My-Form.html");
    expect(links[1].href).toBe("mailto:?subject=My%20Form&body=Attach%3A%20My-Form.html");
    const noShare = await shareOrganizationFormHtml("<html></html>", "", { doc, urls, nav: {} });
    expect(noShare).toEqual({ outcome: "downloaded_with_draft", name: "form.html" });
  });

  it("frames forms without same-origin access", () => {
    expect(ORG_FORM_FRAME_SANDBOX.split(" ")).not.toContain("allow-same-origin");
    expect(ORG_FORM_FRAME_SANDBOX.split(" ")).not.toContain("allow-top-navigation");
    // PR 6599: a popup is a new top-level window outside the frame's limits.
    expect(ORG_FORM_FRAME_SANDBOX.split(" ")).not.toContain("allow-popups");
    expect(ORG_FORM_FRAME_SANDBOX.split(" ")).not.toContain("allow-popups-to-escape-sandbox");
  });
});
