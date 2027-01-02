import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { NOT_FOUND_DOCUMENT, NOT_FOUND_ROBOTS, NOT_FOUND_TITLE, OFFICIAL_SITE_ROUTES, publicRouteHtmlProblem, publicRoutesFor } from "./public-route-metadata.mjs";
import { PUBLIC_ORIGIN } from "../src/lib/publicPageMetadata.js";
import { SPA_ROUTE_PATHS } from "../src/lib/appRoutes.js";
import { verifyMobileAppLinkArtifacts } from "./lib/mobile-app-link-policy.mjs";
import { loadEnv } from "vite";
import { resolveWebBrand } from "./lib/brand-vite-plugin.mjs";
import { applyBrandName } from "../src/lib/shared-core/brand.js";
import { bareLetterNameProblems } from "./lib/bare-letter-names.mjs";
import { STANDALONE_DOCUMENT, STANDALONE_DOCUMENT_ROUTES, standaloneDocumentProblems } from "./member-shell-build.mjs";

const read = (path) => readFileSync(resolve(process.cwd(), path), "utf8");
// The build wrote its own product name into every title
// (scripts/lib/brand-vite-plugin.mjs); resolve it from the same settings.
const mode = process.env.MODE || "production";
const brand = resolveWebBrand({
  env: { ...loadEnv(mode, process.cwd(), "VITE_"), ...loadEnv(mode, process.cwd(), "SOURCE_CODE_URL"), NODE_ENV: process.env.NODE_ENV },
  mode,
  command: "build",
  root: process.cwd(),
});
const sitemap = read("dist/sitemap.xml");
const vercel = JSON.parse(read("vercel.json"));
const spaRoutes = new Set(
  vercel.rewrites
    .filter((entry) => ["/index.html", `/${STANDALONE_DOCUMENT}`].includes(entry.destination) || entry.destination.startsWith("/api/public-page?path="))
    .map((entry) => entry.source),
);

assert.ok(spaRoutes.size > 0, "vercel.json must declare its SPA route allowlist");
assert.equal(vercel.trailingSlash, false, "Vercel must canonicalize trailing-slash SPA URLs before exact allowlist rewrites");
assert.deepEqual(
  [...spaRoutes].sort(),
  [...SPA_ROUTE_PATHS].sort(),
  "vercel.json SPA rewrites must exactly match the application route registry",
);

const publicRoutes = publicRoutesFor(brand.official);
for (const route of publicRoutes) {
  const documentPath = `dist/${route.slice(1)}/index.html`;
  const problem = publicRouteHtmlProblem(read(documentPath), route, brand.name);
  assert.equal(problem, null, `${documentPath} ${problem}`);
  assert.equal(spaRoutes.has(route), false, `${route} is swallowed by the Vercel SPA route allowlist`);
  assert.equal(spaRoutes.has(`${route}/`), false, `${route}/ is swallowed by the Vercel SPA route allowlist`);
}

// A copy's build carries none of the official site's own pages.
if (!brand.official) for (const route of OFFICIAL_SITE_ROUTES) assert.equal(existsSync(resolve(process.cwd(), `dist${route}`)), false, `${route} belongs to the official site only`);

if (PUBLIC_ORIGIN) {
  for (const route of ["/ai-disclosure", "/retention"]) {
    assert.ok(sitemap.includes(`${PUBLIC_ORIGIN}${route}`), `${route} is missing from dist/sitemap.xml`);
  }
  assert.ok(!sitemap.includes(`${PUBLIC_ORIGIN}/verify`), "/verify must remain outside dist/sitemap.xml");
} else {
  // A sitemap URL must be absolute; with no public origin it lists nothing.
  assert.ok(!sitemap.includes("<loc>"), "dist/sitemap.xml lists URLs although Union Ground has no public origin");
}
assert.ok(read("dist/verify/index.html").includes('name="robots" content="noindex, nofollow, noarchive, noai, noimageai"'), "/verify must remain noindex");
verifyMobileAppLinkArtifacts({ root: "dist" });

// #12800: the host's not-found document is the app's own document, so an
// unknown address shows the app's not-found page in the site's chrome. It
// names no canonical address and stays out of every index.
const notFound = read(`dist/${NOT_FOUND_DOCUMENT}`);
assert.ok(notFound.includes(`<title>${applyBrandName(NOT_FOUND_TITLE, brand.name)}</title>`), `dist/${NOT_FOUND_DOCUMENT} has the wrong title`);
assert.ok(notFound.includes(`name="robots" content="${NOT_FOUND_ROBOTS}"`), `dist/${NOT_FOUND_DOCUMENT} must stay noindex`);
assert.ok(!/rel="canonical"|property="og:url"/.test(notFound), `dist/${NOT_FOUND_DOCUMENT} must not name a canonical address`);
assert.ok(/<script type="module"[^>]*src="\/assets\//.test(notFound), `dist/${NOT_FOUND_DOCUMENT} must load the app`);

// the standalone pages' document drops only the member
// shell's preload, and exactly the standalone routes are served it. index.html
// starts the shell through its boot script, which the check reads too.
const appDocument = read("dist/index.html");
const bootFile = /<script async src="\/(assets\/member-shell-boot-[0-9a-f]{12}\.js)"><\/script>/.exec(appDocument)?.[1];
assert.ok(bootFile, "dist/index.html must start the member shell through its boot script");
assert.deepEqual(standaloneDocumentProblems(appDocument, read(`dist/${STANDALONE_DOCUMENT}`), read(`dist/${bootFile}`)), []);
assert.deepEqual(
  vercel.rewrites.filter((entry) => entry.destination === `/${STANDALONE_DOCUMENT}`).map((entry) => entry.source),
  [...STANDALONE_DOCUMENT_ROUTES],
  `only the standalone routes may be served /${STANDALONE_DOCUMENT}`,
);

// #15794: one bare letter key made the whole member shell unreadable in Safari.
assert.deepEqual(bareLetterNameProblems(resolve(process.cwd(), "dist/assets")), []);

console.log(`Verified ${publicRoutes.length} physical public route documents and Vercel exclusions.`);
