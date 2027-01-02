// @vitest-environment node
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { build } from "vite";
import "../src/memberShellStyles.js";
import {
  MEMBER_SHELL_BOOT_PREFIX,
  memberShellPreloadPlugin,
  STANDALONE_DOCUMENT,
  STANDALONE_DOCUMENT_ROUTES,
  standaloneDocumentProblems,
} from "../scripts/member-shell-build.mjs";
import { appCodeSplitting, memberAppBehindSpanish, memberShellChunkFor } from "../scripts/lib/app-chunks.mjs";

const SITE_LOOK = '<script src="/site-look.js" data-vite-ignore></script>';

function fixture() {
  return {
    "index.html": { type: "asset", source: `<head>${SITE_LOOK}<script src="/assets/entry.js"></script><link rel="modulepreload" href="/assets/react.js"></head><body></body>` },
    "about/index.html": { type: "asset", source: "<head></head><body>About</body>" },
    "assets/member.js": { type: "chunk", fileName: "assets/member.js", modules: { "/repo/src/App.jsx": {} }, imports: ["assets/shared.js", "assets/react.js"] },
    "assets/shared.js": { type: "chunk", fileName: "assets/shared.js", modules: {}, imports: ["assets/entry.js"] },
    "assets/entry.js": { type: "chunk", fileName: "assets/entry.js", modules: {}, imports: ["assets/shared.js"] },
    "assets/react.js": { type: "chunk", fileName: "assets/react.js", modules: {}, imports: [] },
  };
}

// The plugin emits the standalone document and the boot script through the
// Rollup context.
function runPlugin(bundle) {
  const context = { emitFile: ({ type, fileName, source }) => { bundle[fileName] = { type, fileName, source }; } };
  memberShellPreloadPlugin().generateBundle.handler.call(context, {}, bundle);
  return bundle;
}

function bootOf(bundle) {
  const name = Object.keys(bundle).find((file) => file.startsWith(MEMBER_SHELL_BOOT_PREFIX));
  return name ? { name, source: bundle[name].source } : null;
}

describe("member shell build boundary", () => {
  it("groups member dependencies without drawing the member shell into a standalone page or vendor chunk", () => {
    const graph = {
      "/repo/src/member.js": { importers: ["/repo/src/App.jsx"], dynamicImporters: [] },
      "/repo/src/common.js": { importers: ["/repo/src/App.jsx", "/repo/src/About.jsx"], dynamicImporters: [] },
      "/repo/src/About.jsx": { importers: [], dynamicImporters: ["/repo/src/AppRouter.jsx"] },
      "/repo/src/initial.js": { importers: ["/repo/src/App.jsx", "/repo/src/main.jsx"], dynamicImporters: [] },
    };
    const context = { getModuleInfo: (id) => graph[id] ?? null };
    expect(memberShellChunkFor("/repo/src/member.js", context)).toBe("member-shell");
    expect(memberShellChunkFor("/repo/src/common.js", context)).toBe("member-shared");
    expect(memberShellChunkFor("/repo/src/initial.js", context)).toBe("app-initial");
    expect(memberShellChunkFor("/repo/node_modules/react/index.js", context)).toBeNull();
    expect(memberShellChunkFor("/repo/src/lib/i18n.js", context)).toBeNull();
    expect(memberShellChunkFor("/repo/node_modules/lucide-react/icon.js", context)).toBeNull();
  });

  it("gives Spanish text the member app reads a chunk of its own, so a Spanish public page never downloads the app", () => {
    const graph = {
      "/repo/src/lib/i18n/refusals.js": { importers: ["/repo/src/App.jsx", "/repo/src/lib/i18n/es.js"], dynamicImporters: [] },
      "/repo/src/lib/i18n/es.js": { importers: [], dynamicImporters: ["/repo/src/lib/i18n.js"] },
      "/repo/src/words.js": { importers: ["/repo/src/App.jsx"], dynamicImporters: [] },
    };
    const context = { getModuleInfo: (id) => graph[id] ?? null };
    // A file directly in lib/i18n that registers with a feature is not part of the English catalogue.
    expect(memberShellChunkFor("/repo/src/lib/i18n/workplaceIssueRefusals.js", { getModuleInfo: (id) => id.endsWith("workplaceIssueRefusals.js") ? graph["/repo/src/lib/i18n/refusals.js"] : graph[id] ?? null })).toBeNull();
    expect(memberShellChunkFor("/repo/src/words.js", context)).toBe("member-shell");
  });

  it("stops a build whose Spanish catalogue downloads the member app", () => {
    const chunk = (fileName, module, imports = [], isEntry = false) => ({ type: "chunk", fileName, isEntry, imports, modules: { [module]: {} } });
    const bundle = {
      "es.js": chunk("es.js", "/repo/src/lib/i18n/es.js", ["words.js"]),
      "words.js": chunk("words.js", "/repo/src/words.js"),
      "shell.js": chunk("shell.js", "/repo/src/App.jsx", ["words.js"]),
    };
    expect(memberAppBehindSpanish(bundle)).toEqual([]);
    bundle["words.js"].imports.push("shell.js");
    expect(memberAppBehindSpanish(bundle)).toEqual(["shell.js"]);
  });

  it("keeps shared background assets out of the public landing chunk", () => {
    const home = "/repo/src/views/PublicLanding.jsx";
    const graph = {
      "/preferences.js": { importers: ["/repo/src/App.jsx", "/backdrop.jsx"], dynamicImporters: [] },
      "/glass.css": { importers: ["/backdrop.jsx"], dynamicImporters: [] },
      "/backdrop.jsx": { importers: [home, "/today.jsx"], dynamicImporters: [] },
      "/today.jsx": { importers: [], dynamicImporters: ["/repo/src/App.jsx"] },
      "/rings.jsx": { importers: [home], dynamicImporters: [] },
    };
    const context = { getModuleInfo: (id) => graph[id] ?? null };
    expect(memberShellChunkFor("/preferences.js", context)).toBe("member-shared");
    expect(memberShellChunkFor("/glass.css", context)).toBe("member-shared");
    expect(memberShellChunkFor("/backdrop.jsx", context)).toBe("member-shared");
    expect(memberShellChunkFor("/rings.jsx", context)).toBe("public-home");
  });

  it("emits shared lazy-page helpers outside the entry's static closure", async () => {
    const modules = {
      "/repo/src/main.jsx": 'export { member, about } from "./AppRouter.jsx";',
      "/repo/src/AppRouter.jsx": 'export const member = () => import("./App.jsx"); export const about = () => import("./About.jsx");',
      "/repo/src/App.jsx": 'export { value } from "./common.js";',
      "/repo/src/About.jsx": 'export { value } from "./common.js";',
      "/repo/src/common.js": 'export { value } from "./dependency.js";',
      "/repo/src/dependency.js": 'export const value = "shared lazy value";',
    };
    const { output } = await build({
      configFile: false, envDir: false, logLevel: "silent",
      plugins: [{ name: "lazy-helper-fixture", resolveId(id, importer) {
        const path = id.startsWith(".") ? `${importer.slice(0, importer.lastIndexOf("/") + 1)}${id.slice(2)}` : id;
        return path in modules ? path : null;
      }, load: (id) => modules[id] }],
      build: { write: false, modulePreload: false, minify: false, rolldownOptions: {
        input: "/repo/src/main.jsx", preserveEntrySignatures: "allow-extension", output: { codeSplitting: appCodeSplitting },
      } },
    });
    const chunks = output.filter((item) => item.type === "chunk");
    const eager = new Set();
    const visit = (chunk) => {
      if (eager.has(chunk)) return;
      eager.add(chunk);
      chunk.imports.forEach((file) => visit(chunks.find((item) => item.fileName === file)));
    };
    visit(chunks.find((item) => item.isEntry));
    const initialModules = [...eager].flatMap((chunk) => Object.keys(chunk.modules));
    expect(initialModules).not.toContain("/repo/src/common.js");
    expect(initialModules).not.toContain("/repo/src/dependency.js");
    const shared = chunks.find((chunk) => "/repo/src/dependency.js" in chunk.modules);
    expect(shared.fileName).toContain("member-shared");
    for (const route of ["/repo/src/App.jsx", "/repo/src/About.jsx"]) {
      expect(chunks.find((chunk) => route in chunk.modules).imports).toContain(shared.fileName);
    }
  });

  // PERF-UG-PUBLIC-HOME-WITHOUT-MEMBER-APP-20261219: index.html
  // starts the shell's preloads through one async boot script, early in the
  // head, and lists none of them itself.
  it("starts the shell and its static imports once from the boot script, without a cyclic walk", () => {
    const bundle = runPlugin(fixture());
    const html = bundle["index.html"].source;
    const boot = bootOf(bundle);
    expect(boot.name).toMatch(/^assets\/member-shell-boot-[0-9a-f]{12}\.js$/);
    expect(html).toContain(`${SITE_LOOK}\n    <script async src="/${boot.name}"></script>`);
    expect(html).not.toContain('href="/assets/member.js"');
    expect(html).not.toContain('href="/assets/shared.js"');
    expect(html.match(/href="\/assets\/react.js"/g)).toHaveLength(1);
    expect(html.match(/src="\/assets\/entry.js"/g)).toHaveLength(1);
    expect(boot.source).toContain('var files = ["/assets/member.js","/assets/shared.js"];');
    expect(boot.source).not.toContain("/assets/react.js");
    expect(boot.source).not.toContain("/assets/entry.js");
    expect(bundle["about/index.html"].source).toBe("<head></head><body>About</body>");
  });

  it("names the boot script after its content", () => {
    const first = bootOf(runPlugin(fixture()));
    const changed = fixture();
    changed["assets/member.js"].fileName = "assets/member-2.js";
    changed["assets/member-2.js"] = changed["assets/member.js"];
    delete changed["assets/member.js"];
    const second = bootOf(runPlugin(changed));
    expect(second.name).not.toBe(first.name);
    expect(bootOf(runPlugin(fixture())).name).toBe(first.name);
  });

  it.each(["shell", "document", "dependency", "head", "site look"])("fails the build instead of silently losing the %s preload", (missing) => {
    const bundle = fixture();
    if (missing === "shell") delete bundle["assets/member.js"];
    if (missing === "document") delete bundle["index.html"];
    if (missing === "dependency") delete bundle["assets/shared.js"];
    if (missing === "head") bundle["index.html"].source = "<body></body>";
    if (missing === "site look") bundle["index.html"].source = bundle["index.html"].source.replace(SITE_LOOK, "");
    expect(() => runPlugin(bundle)).toThrow(/Member shell preload/);
  });

  // Tooling ledger 639: the standalone pages never render MemberApp, so their
  // document keeps every other preload, listed in the document, and never the
  // shell's own.
  it("emits the standalone document as the app document with the shell's dependencies listed and no boot script", () => {
    const bundle = runPlugin(fixture());
    const html = bundle["index.html"].source;
    const boot = bootOf(bundle);
    const standalone = bundle[STANDALONE_DOCUMENT].source;
    expect(standalone).toBe(html.replace(`\n    <script async src="/${boot.name}"></script>`, "").replace("</head>", '<link rel="modulepreload" crossorigin href="/assets/shared.js">\n</head>'));
    expect(standalone).not.toContain('href="/assets/member.js"');
    expect(standalone).not.toContain("member-shell-boot-");
    expect(standalone.match(/href="\/assets\/shared.js"/g)).toHaveLength(1);
    expect(standalone.match(/src="\/assets\/entry.js"/g)).toHaveLength(1);
    expect(standaloneDocumentProblems(html, standalone, boot.source)).toEqual([]);
  });

  it("keeps the public Home's own chunk out of the standalone document but in the boot script", () => {
    const bundle = runPlugin({
      "index.html": { type: "asset", source: `<head>\n    ${SITE_LOOK}\n<script type="module" crossorigin src="/assets/index-Q1.js"></script>\n  </head><body></body>` },
      "assets/member-shell-AbC12345.js": { type: "chunk", fileName: "assets/member-shell-AbC12345.js", modules: { "/repo/src/App.jsx": {} }, imports: ["assets/member-shared-XyZ12345.js", "assets/index-Q1.js"], dynamicImports: ["assets/public-home-Hm12345.js"] },
      "assets/member-shared-XyZ12345.js": { type: "chunk", fileName: "assets/member-shared-XyZ12345.js", modules: {}, imports: ["assets/index-Q1.js"] },
      "assets/public-home-Hm12345.js": { type: "chunk", fileName: "assets/public-home-Hm12345.js", modules: { "/repo/src/views/PublicLanding.jsx": {} }, imports: ["assets/member-shared-XyZ12345.js"] },
      "assets/index-Q1.js": { type: "chunk", fileName: "assets/index-Q1.js", modules: {}, imports: [] },
    });
    const html = bundle["index.html"].source;
    const boot = bootOf(bundle);
    const standalone = bundle[STANDALONE_DOCUMENT].source;
    expect(boot.source).toContain('var shell = "/assets/member-shell-AbC12345.js";');
    expect(boot.source).toContain('var home = "/assets/public-home-Hm12345.js";');
    expect(boot.source).toContain('var files = ["/assets/member-shell-AbC12345.js","/assets/member-shared-XyZ12345.js","/assets/public-home-Hm12345.js"];');
    expect(standalone).toContain('  <link rel="modulepreload" crossorigin href="/assets/member-shared-XyZ12345.js">\n</head>');
    expect(standalone).not.toContain("public-home");
    expect(standaloneDocumentProblems(html, standalone, boot.source)).toEqual([]);
  });

  it("refuses to overwrite an existing standalone document", () => {
    const bundle = fixture();
    bundle[STANDALONE_DOCUMENT] = { type: "asset", source: "<head></head>" };
    expect(() => runPlugin(bundle)).toThrow(/would overwrite/);
  });

  it("fails the build check when the standalone document gains the shell or index.html loses its boot script", () => {
    const boot = 'var shell = "/assets/member-shell-AbC12345.js";\n  var home = null;\n  var files = ["/assets/member-shell-AbC12345.js","/assets/member-shared-XyZ12345.js"];';
    const bootLine = '\n    <script async src="/assets/member-shell-boot-0123456789ab.js"></script>';
    const shell = '<link rel="modulepreload" crossorigin href="/assets/member-shell-AbC12345.js">\n';
    const shared = '<link rel="modulepreload" crossorigin href="/assets/member-shared-XyZ12345.js">\n';
    const index = `<head>${SITE_LOOK}${bootLine}<script type="module" crossorigin src="/assets/index-Q1.js"></script>\n</head>`;
    const standalone = index.replace(bootLine, "").replace("</head>", `${shared}</head>`);
    expect(standaloneDocumentProblems(index, standalone, boot)).toEqual([]);
    expect(standaloneDocumentProblems(index, standalone.replace(shared, `${shell}${shared}`), boot)).toEqual([
      `${STANDALONE_DOCUMENT} carries the member shell preload`,
      `${STANDALONE_DOCUMENT} differs from index.html by more than the member shell boot`,
    ]);
    expect(standaloneDocumentProblems(index, index, boot)).toEqual([
      `${STANDALONE_DOCUMENT} carries the member shell preload`,
      `${STANDALONE_DOCUMENT} differs from index.html by more than the member shell boot`,
    ]);
    expect(standaloneDocumentProblems(index.replace(bootLine, ""), standalone, boot)).toEqual(["index.html carries 0 member shell boot scripts, not 1"]);
    expect(standaloneDocumentProblems(index.replace("</head>", `${shell}</head>`), standalone, boot)).toEqual([
      "index.html lists a member shell preload itself",
      `${STANDALONE_DOCUMENT} differs from index.html by more than the member shell boot`,
    ]);
    expect(standaloneDocumentProblems(index, standalone.replace(shared, ""), boot)).toEqual([
      `${STANDALONE_DOCUMENT} differs from index.html by more than the member shell boot`,
    ]);
    expect(standaloneDocumentProblems(index, standalone, "")).toEqual(["the member shell boot script names no shell, home or files"]);
  });


  it("keeps the entry router independent of member-only imports", () => {
    const source = readFileSync("src/AppRouter.jsx", "utf8");
    expect(source).toContain('import("./App.jsx")');
    expect(source).not.toMatch(/import\s+[^;]*from\s+["']\.\/App\.jsx["']/);
    for (const memberOnly of ["./lib/memberApi.js", "./lib/outbox.js", "./views/TodayView.jsx"]) {
      expect(source).not.toContain(memberOnly);
    }
    const config = readFileSync("vite.config.mjs", "utf8");
    expect(config.indexOf("publicRouteMetadataPlugin(),")).toBeLessThan(config.indexOf("memberShellPreloadPlugin(),"));
  });

  it("keeps shared cascade styles eager and loads feature-only sheets with their renderers", () => {
    const main = readFileSync("src/main.jsx", "utf8");
    expect(main.indexOf('import "./memberShellStyles.js"')).toBeLessThan(main.indexOf('import "./styles.css"'));
    const styles = readFileSync("src/memberShellStyles.js", "utf8");
    expect(styles).toContain('import "./components/authStory.css"');
    expect(styles).toContain('import "./features/memberHome/whatMattersNow.css"');
    expect(styles).toContain('import "./views/homeStewardRoster.css"');
    // Ledger 1625: route-owned feature sheets load with their renderers.
    for (const sheet of ["homeNudges", "welcomeBack", "homeTakeover", "learningContent", "issueIntelligence", "MemberGuideLayers", "OrgStartGuide", "StaffGuides", "personalReminders", "quarterlyGate", "OnboardingHud", "learningPeriod"]) {
      expect(styles, sheet).not.toContain(`${sheet}.css`);
    }
    for (const [renderer, sheet] of [
      ["src/features/memberHome/HomeTakeover.jsx", "homeTakeover"],
      ["src/features/memberHome/HomeNudgeSlot.jsx", "homeNudges"],
      ["src/features/memberHome/WelcomeBack.jsx", "welcomeBack"],
      ["src/features/learningContent/LearningHomeCard.jsx", "learningContent"],
      ["src/features/learningContent/LearningLearnArea.jsx", "learningContent"],
      ["src/features/issueIntelligence/IssueSignals.jsx", "issueIntelligence"],
      ["src/features/onboardingGuideEngine/MemberGuideLayers.jsx", "MemberGuideLayers"],
      ["src/features/onboardingGuideEngine/OrgStartGuideCard.jsx", "OrgStartGuide"],
      ["src/features/onboardingGuideEngine/StaffGuides.jsx", "StaffGuides"],
      ["src/features/personalReminders/PersonalReminders.jsx", "personalReminders"],
      ["src/features/engagement/QuarterlySurveyGate.jsx", "quarterlyGate"],
      ["src/components/OnboardingHud.jsx", "OnboardingHud"],
      ["src/features/learningPeriod/LearningPeriod.jsx", "learningPeriod"],
    ]) expect(readFileSync(renderer, "utf8"), renderer).toContain(`./${sheet}.css`);
    expect(styles).not.toMatch(/import\s+[^;]*\.jsx/);
  });
});
