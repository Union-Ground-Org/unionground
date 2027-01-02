// @vitest-environment node
// PERF-UNIONGROUND-FIRST-PAINT-TRIM-PDF-LEGAL-DIRECTORY-SETBACK-COPY-20261218
// (#14628): PDF layout, the pending legal directory and notice wording run
// only when a person saves a PDF, a legal release is read or a notice is
// drawn or searched, so they load then, not before first paint. A static import from the app document's entry (src/main.jsx) or the
// member shell (src/App.jsx, preloaded by index.html) would put them back.
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { parse } from "@babel/parser";
import { describe, expect, it, vi } from "vitest";
import * as legalReleaseBundle from "../src/lib/legalReleaseBundle.js";
import { loadBundledLegalReleaseFiles, loadPublishedWebVersions } from "../src/lib/legalReleaseLoader.js";

// Follow real static import/re-export edges, including barrels. Dynamic
// import() calls are expressions, not declarations, so they are not edges.
function staticClosure(entry) {
  const seen = new Set();
  function visit(file) {
    if (seen.has(file)) return;
    seen.add(file);
    const ast = parse(readFileSync(file, "utf8"), { sourceType: "module", plugins: ["jsx"] });
    for (const node of ast.program.body) {
      if (!["ImportDeclaration", "ExportNamedDeclaration", "ExportAllDeclaration"].includes(node.type)
        || !node.source?.value.startsWith(".")) continue;
      const path = resolve(dirname(file), node.source.value);
      const target = [path, `${path}.js`, `${path}.jsx`, `${path}/index.js`]
        .find((candidate) => /\.[jt]sx?$/.test(candidate) && existsSync(candidate));
      if (target) visit(target);
    }
  }
  visit(resolve(entry));
  return seen;
}

const LAZY_MODULES = [
  "src/lib/pdfPages.js",
  "src/lib/formFilingPdf.js",
  "content/legal/pending/directory.js",
  "src/lib/legalPending.js",
  "src/lib/legalReleaseBundle.js",
  // Notice wording, setback notices included: the Search page imports it with
  // its own chunk and the command palette loads it as it opens.
  "src/lib/notificationBody.js",
  "src/lib/setbackNoticeCopy.js",
  // The demo's case tools: demoCaseworkLater.js loads them with the first question (#16894).
  "src/lib/demoCaseworkApi.js",
];

describe("the committee member's issue panel (#8040)", () => {
  it("is fetched after the desk", () => {
    const loaded = staticClosure("src/views/StewardView.jsx");
    expect(loaded.has(resolve("src/features/issueIntelligence/DeskIssueSignals.jsx"))).toBe(true);
    for (const file of ["IssueSignals.jsx", "api.js", "model.js"]) expect(loaded.has(resolve(`src/features/issueIntelligence/${file}`)), file).toBe(false);
  });
});

describe("casework first paint (#16668)", () => {
  it.each(["CasesView", "StewardView"])("keeps open-record tools out of %s until requested", (view) => {
    const loaded = staticClosure(`src/views/${view}.jsx`);
    expect(loaded.has(resolve("src/components/WorkspacePages.jsx"))).toBe(true);
    const deferred = [
      "src/features/payProofLog/PayAndProofSharedPanels.jsx",
      "src/components/EvidenceUpload.jsx",
      ...(view === "StewardView" ? [
        "src/features/caseIntake/StewardCaseIntake.jsx",
        // The composer of an announcement fetches these; the desk opens without them (#8040).
        "src/features/decisionGuides/DecisionGuideAttach.jsx",
        "src/features/decisionGuides/DecisionGuideEditor.jsx",
        "src/features/decisionGuides/DecisionGuideView.jsx",
        // A handed-in form's files and signature come with the form (#8040).
        "src/components/FormFilingFields.jsx",
        "src/components/SignaturePad.jsx",
      ] : [
        "src/components/WageClaimDeadlinesPanel.jsx",
        ]),
    ];
    expect(deferred.filter((file) => loaded.has(resolve(file)))).toEqual([]);
  });

  // Split of #16672: a module that loads on demand must not also be a static
  // dependency of a screen that holds typed words. A failed download of such a
  // module replaces that screen and can reload the page, which drops the draft.
  // Messages keeps a reply; the member case dialog keeps its own edits; the
  // steward desk keeps a case note, a thread reply and the linked-case note.
  it("keeps every remaining on-demand module off every screen that holds typed words", () => {
    const root = resolve(".");
    const lazyModules = new Map();
    const importSpecifier = (loader) => {
      let found = null;
      const scan = (node) => {
        if (!node || typeof node !== "object" || found) return;
        if (node.type === "ImportExpression" && node.source?.type === "StringLiteral") found = node.source.value;
        for (const value of Object.values(node)) {
          if (Array.isArray(value)) value.forEach((child) => child?.type && scan(child));
          else if (value && typeof value === "object" && value.type) scan(value);
        }
      };
      scan(loader);
      return found;
    };
    // shellPart also builds the rail, the command palette and the record
    // actions, which have always loaded on demand. This proof covers only
    // the panels this change defers, including one named through a binding.
    const bindings = new Map();
    const callSource = (node) => {
      const callee = node.callee?.type === "Identifier" ? node.callee.name : "";
      if (callee !== "lazyPanel") return null;
      const loader = node.arguments[0];
      if (loader?.type === "Identifier") return bindings.get(loader.name) ?? null;
      const calls = [];
      const scanCalls = (node) => {
        if (!node || typeof node !== "object") return;
        if (node.type === "CallExpression" && node.callee?.type === "Identifier") calls.push(node.callee.name);
        for (const value of Object.values(node)) {
          if (Array.isArray(value)) value.forEach((child) => child?.type && scanCalls(child));
          else if (value && typeof value === "object" && value.type) scanCalls(value);
        }
      };
      scanCalls(loader);
      for (const name of calls) if (bindings.has(name)) return bindings.get(name);
      return importSpecifier(loader);
    };
    function walk(node, visit) {
      if (!node || typeof node !== "object") return;
      visit(node);
      for (const value of Object.values(node)) {
        if (Array.isArray(value)) value.forEach((child) => child?.type && walk(child, visit));
        else if (value && typeof value === "object" && value.type) walk(value, visit);
      }
    }
    for (const host of ["src/App.jsx", "src/views/CasesView.jsx", "src/views/StewardView.jsx"]) {
      const ast = parse(readFileSync(host, "utf8"), { sourceType: "module", plugins: ["jsx"] });
      walk(ast, (node) => {
        if (node.type === "VariableDeclarator" && node.id?.type === "Identifier") {
          const specifier = importSpecifier(node.init);
          if (specifier) bindings.set(node.id.name, specifier);
        }
        if (node.type === "FunctionDeclaration" && node.id?.type === "Identifier") {
          const specifier = importSpecifier(node.body);
          if (specifier) bindings.set(node.id.name, specifier);
        }
      });
      walk(ast, (node) => {
        if (node.type !== "CallExpression") return;
        const specifier = callSource(node);
        if (!specifier) return;
        const path = resolve(dirname(resolve(host)), specifier);
        const target = [path, `${path}.js`, `${path}.jsx`].find((candidate) => existsSync(candidate));
        expect(target, `${host} defers ${specifier}`).toBeTruthy();
        lazyModules.set(target.slice(root.length + 1), target);
      });
    }
    // The list is the proof. Dropping one of these deferrals, or adding one,
    // changes it and fails here until the draft check below is re-read.
    expect([...lazyModules.keys()].sort()).toEqual([
      "src/components/ArchivedFilesPanel.jsx",
      "src/components/CaseBulkActions.jsx",
      "src/components/CaseHistoryTimeline.jsx",
      "src/components/CaseworkOperationsPanel.jsx",
      "src/components/EvidenceUpload.jsx",
      // A failed download holds Approve in the form window; the note stays (steward-form-filing-download.test.jsx).
      "src/components/FormFilingFields.jsx",
      "src/components/StewardCaseFiles.jsx",
      "src/components/StewardPrivateReminders.jsx",
      "src/components/WageClaimDeadlinesPanel.jsx",
      "src/features/caseHandoff/CaseHandoff.jsx",
      "src/features/caseIntake/StewardCaseIntake.jsx",
      "src/features/caseIntake/StewardOpenReports.jsx",
      "src/features/caseNotes/StewardAway.jsx",
      "src/features/connectedWorkflows/ConnectedRecordActions.jsx",
      "src/features/connectedWorkflows/ConnectedReminders.jsx",
      "src/features/decisionGuides/DecisionGuideAttach.jsx",
      "src/features/memberContacts/MemberContactLog.jsx",
      "src/features/notices/OfficerNoticeDesk.jsx",
      "src/features/payProofLog/PayAndProofSharedPanels.jsx",
      "src/features/personalReminders/PersonalReminders.jsx",
      "src/features/seniority/SeniorityPanel.jsx",
    ]);
    // The two findings that blocked #16672. Each helper loads both through a
    // deferred panel and through a screen that holds typed words. Every one of
    // those loaders is itself a lazyPanel, so a failed shared download stays in
    // its own panel and neither Messages nor the desk is replaced.
    const sharedHelpers = [
      "src/features/connectedWorkflows/actions.js",
      "src/lib/assignmentNoticeText.js",
      "src/lib/attachmentPracticeHint.js",
    ];
    const draftScreens = [
      "src/views/MessagesView.jsx",
      "src/views/CasesView.jsx",
      "src/views/StewardView.jsx",
    ];
    // A screen that imports a module itself loads it with the page, so another
    // view deferring the same module cannot fail that screen's download. Only
    // a screen that reaches it through something else is exposed.
    const directImports = (file) => {
      const found = new Set();
      const ast = parse(readFileSync(file, "utf8"), { sourceType: "module", plugins: ["jsx"] });
      for (const node of ast.program.body) {
        if (node.type !== "ImportDeclaration" || !node.source.value.startsWith(".")) continue;
        const path = resolve(dirname(resolve(file)), node.source.value);
        const target = [path, `${path}.js`, `${path}.jsx`].find((candidate) => existsSync(candidate));
        if (target) found.add(target);
      }
      return found;
    };
    const shared = [];
    for (const screen of draftScreens) {
      const loaded = staticClosure(screen);
      const own = directImports(screen);
      for (const [name, file] of lazyModules) {
        if (loaded.has(file) && !own.has(file)) shared.push(`${screen} reaches ${name} only through another file`);
      }
    }
    expect(shared).toEqual([]);
    // The screens that hold typed words load these helpers through their own
    // panels. Each panel is created with lazyPanel, whose boundary keeps a
    // failed shared download inside the panel: the reply, the case note and the
    // seniority list stay mounted. StewardPanels is only Suspense, so a plain
    // lazyView here would replace the desk.
    const bounded = [
      ["src/App.jsx", "ConnectedRecordActions"],
      ["src/views/StewardView.jsx", "CaseBulkActions"],
      ["src/views/StewardView.jsx", "StewardSeniority"],
    ];
    const unbounded = bounded.filter(([host, name]) => {
      const source = readFileSync(host, "utf8");
      return !new RegExp(`const ${name} = lazyPanel\\(`).test(source);
    }).map(([host, name]) => `${host} loads ${name} without a panel boundary`);
    expect(unbounded).toEqual([]);
    // The caseload rows' boxes are a part of the bar's panel, not one of their own.
    expect(readFileSync("src/views/StewardView.jsx", "utf8")).toContain('const CaseSelectBox = CaseBulkActions.part("CaseSelectBox");');
    // Each shared helper really is reached by one of those bounded panels, so
    // the list above is not passing against a helper nobody loads.
    const panelFiles = new Map([
      ["ConnectedRecordActions", "src/features/connectedWorkflows/ConnectedRecordActions.jsx"],
      ["CaseBulkActions", "src/components/CaseBulkActions.jsx"],
      ["StewardSeniority", "src/features/seniority/SeniorityPanel.jsx"],
    ]);
    const orphan = sharedHelpers.filter((helper) => ![...panelFiles.values()]
      .some((file) => staticClosure(file).has(resolve(helper))));
    expect(orphan).toEqual([]);
    const recordActions = staticClosure("src/features/connectedWorkflows/ConnectedRecordActions.jsx");
    expect(recordActions.has(resolve("src/features/connectedWorkflows/actions.js"))).toBe(true);
    const bulkActions = staticClosure("src/components/CaseBulkActions.jsx");
    expect(bulkActions.has(resolve("src/lib/assignmentNoticeText.js"))).toBe(true);
    const seniority = staticClosure("src/features/seniority/SeniorityPanel.jsx");
    expect(seniority.has(resolve("src/lib/attachmentPracticeHint.js"))).toBe(true);
    const steward = staticClosure("src/views/StewardView.jsx");
    expect(steward.has(resolve("src/components/CaseBulkActions.jsx"))).toBe(false);
    expect(steward.has(resolve("src/features/seniority/SeniorityPanel.jsx"))).toBe(false);
  });
});

describe("a chart shared in a message (#8040)", () => {
  // The desk, Messages and the member's cases drew no chart, yet each brought the whole
  // Pulse drawing, its words and its stylesheet with its first view.
  it.each(["StewardView", "MessagesView", "CasesView"])("%s loads the drawing with the first message that is one", (view) => {
    const loaded = staticClosure(`src/views/${view}.jsx`);
    expect(loaded.has(resolve("src/features/pulse/ui/SharedChart.jsx"))).toBe(view !== "CasesView");
    for (const file of ["ui/LiveSharedChart.jsx", "ui/PulseChart.jsx", "pulseCopy.js", "pulseApi.js"]) {
      expect(loaded.has(resolve(`src/features/pulse/${file}`)), `${view} statically reaches ${file}`).toBe(false);
    }
    // In a panel of its own: a failed download replaces that message, never the page around it.
    expect(readFileSync("src/features/pulse/ui/SharedChart.jsx", "utf8")).toContain("const LiveSharedChart = lazyPanel(");
  });
});

describe("first-paint lazy modules (#14628)", () => {
  it.each(["src/main.jsx", "src/App.jsx"])("keeps PDF layout, the pending legal directory and notice wording out of %s", (entry) => {
    const loaded = staticClosure(entry);
    // The walk reaches the member shell's real dependencies, so an empty
    // closure cannot pass by accident.
    expect(loaded.size).toBeGreaterThan(100);
    for (const path of LAZY_MODULES) expect(loaded.has(resolve(path)), `${entry} statically reaches ${path}`).toBe(false);
  });

  it("hands the lazily loaded legal bundle's answers through unchanged", async () => {
    expect(await loadBundledLegalReleaseFiles()).toEqual(legalReleaseBundle.bundledLegalReleaseFiles());
    const versions = vi.spyOn(legalReleaseBundle, "loadPublishedWebVersions").mockResolvedValue({ terms: "v" });
    const fetcher = vi.fn();
    expect(await loadPublishedWebVersions(["terms"], undefined, fetcher)).toEqual({ terms: "v" });
    expect(versions).toHaveBeenCalledWith(["terms"], undefined, fetcher);
    versions.mockRestore();
  });
});
