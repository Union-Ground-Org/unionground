import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { canonicalUrlForPath, metadataForPath, robotsForPath, SOCIAL_IMAGE_URL } from "../src/lib/publicPageMetadata.js";
import { applyBrandName } from "../src/lib/shared-core/brand.js";
import { servedPageText } from "./lib/public-served-text.mjs";
import { LEGAL_CHANGELOG_PATH, LEGAL_INSTRUMENT_PATHS } from "../src/lib/legalInstruments.js";

export const PUBLIC_STATIC_ROUTES = [
  "/about",
  "/contact",
  "/operator",
  "/privacy",
  "/subprocessors",
  "/telemetry",
  "/privacy/deletion-request",
  "/terms",
  "/accessibility",
  "/accessibility/statement",
  "/ai-disclosure",
  "/retention",
  "/verify",
  // The instrument route behind each summary and the public version history
  //: crawler-visible documents like every
  // other public legal route, registered from the one instrument source.
  ...LEGAL_INSTRUMENT_PATHS,
  LEGAL_CHANGELOG_PATH,
];

// The official site's own pages (src/lib/officialSite.js). A copy has none of
// them, so its build writes no document for these addresses.
export const OFFICIAL_SITE_ROUTES = ["/pilot", "/press", "/pricing"];
export const publicRoutesFor = (official) => (official ? [...PUBLIC_STATIC_ROUTES, ...OFFICIAL_SITE_ROUTES] : PUBLIC_STATIC_ROUTES);

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function replaceMeta(html, attribute, key, content) {
  const escapedKey = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(`<meta\\s+[^>]*${attribute}=["']${escapedKey}["'][^>]*>`, "i");
  return html.replace(pattern, (tag) => tag.replace(/content=["'][^"']*["']/i, `content="${escapeHtml(content)}"`));
}

// The shell's crawl text is Home's. Every other public page puts its own
// heading and words in its place and keeps what follows: the independence
// line, the crawler notice in both languages, and the company links.
const HOME_TEXT = /<h1>[^<]*<\/h1>[\s\S]*?(?=<p>The public demonstration uses fictional)/;

function replaceServedText(html, text) {
  if (!HOME_TEXT.test(html)) throw new Error("The shell's crawl text has moved; update HOME_TEXT");
  return html.replace(HOME_TEXT, () => `${text}\n        `);
}

export function renderPublicRouteHtml(shell, route) {
  const metadata = metadataForPath(route);
  if (metadata.path !== route) throw new Error(`No public metadata registered for ${route}`);
  // No canonical URL, og:url or social image while Union Ground has no
  // public origin (src/lib/publicPageMetadata.js); a canonical link already in
  // the shell is dropped rather than left pointing elsewhere.
  const canonical = canonicalUrlForPath(metadata.path);
  const robots = robotsForPath(route);
  let html = shell.replace(/<title>[\s\S]*?<\/title>/i, `<title>${escapeHtml(metadata.title)}</title>`);
  html = canonical
    ? html.replace(/<link\s+rel=["']canonical["'][^>]*>/i, `<link rel="canonical" href="${escapeHtml(canonical)}" />`)
    : html.replace(/\s*<link\s+rel=["']canonical["'][^>]*>/i, "");
  html = replaceMeta(html, "name", "description", metadata.description);
  html = replaceMeta(html, "name", "robots", robots);
  html = replaceMeta(html, "property", "og:title", metadata.title);
  html = replaceMeta(html, "property", "og:description", metadata.description);
  if (canonical) html = replaceMeta(html, "property", "og:url", canonical);
  if (SOCIAL_IMAGE_URL) html = replaceMeta(html, "property", "og:image", SOCIAL_IMAGE_URL);
  html = replaceMeta(html, "name", "twitter:title", metadata.title);
  html = replaceMeta(html, "name", "twitter:description", metadata.description);
  if (SOCIAL_IMAGE_URL) html = replaceMeta(html, "name", "twitter:image", SOCIAL_IMAGE_URL);
  return replaceServedText(html, servedPageText(route, metadata));
}

// What a built public page must say, compared with the text as the document
// writes it: a title with "&" in it is "&amp;" in the HTML. The build check and
// tests/site-discovery.test.js both read this, so a title the check would
// refuse fails a test before it can stop a Production build.
export function publicRouteHtmlProblem(html, route, brandName = "Union Ground") {
  const canonical = canonicalUrlForPath(route);
  const title = applyBrandName(metadataForPath(route).title, brandName);
  if (!html.includes(`<title>${escapeHtml(title)}</title>`)) return "has the wrong title";
  if (canonical) {
    if (!html.includes(`rel="canonical" href="${canonical}"`)) return "has the wrong canonical URL";
    if (!html.includes(`property="og:url" content="${canonical}"`)) return "has the wrong Open Graph URL";
  } else {
    // No public origin yet: no document may claim a canonical or og:url.
    if (html.includes('rel="canonical"')) return "names a canonical URL without a public origin";
    if (html.includes('property="og:url"')) return "names an Open Graph URL without a public origin";
  }
  if (!html.includes(`name="robots" content="${robotsForPath(route)}"`)) return "has the wrong robots policy";
  return null;
}

// The document the host serves, with a 404 status, for every address it does
// not know. It is the app's own document, so an unknown address gets the app's
// not-found page (src/views/NotFoundView.jsx) in the site's header and footer
// and the day's look, never a second, hand-drawn page that drifts from the
// site. It names no canonical address and stays out of every index.
export const NOT_FOUND_DOCUMENT = "404.html";
export const NOT_FOUND_TITLE = "Page not found | Union Ground";
export const NOT_FOUND_ROBOTS = "noindex, nofollow, noarchive, noai, noimageai";

export function renderNotFoundHtml(shell) {
  let html = shell.replace(/<title>[\s\S]*?<\/title>/i, `<title>${escapeHtml(NOT_FOUND_TITLE)}</title>`);
  html = html.replace(/\s*<link\s+rel=["']canonical["'][^>]*>/i, "");
  html = html.replace(/\s*<meta\s+property=["']og:url["'][^>]*>/i, "");
  html = replaceMeta(html, "name", "robots", NOT_FOUND_ROBOTS);
  html = replaceMeta(html, "property", "og:title", NOT_FOUND_TITLE);
  html = replaceMeta(html, "name", "twitter:title", NOT_FOUND_TITLE);
  return html;
}

export function publicRouteMetadataPlugin({ official = false } = {}) {
  const routes = publicRoutesFor(official);
  const installDevRouteDocuments = (server) => {
    server.middlewares.use(async (request, response, next) => {
      const url = new URL(request.url || "/", "http://localhost");
      const route = url.pathname.replace(/\/+$/, "") || "/";
      if (!routes.includes(route) || !["GET", "HEAD"].includes(request.method || "GET")) {
        next();
        return;
      }
      try {
        const shell = await readFile(resolve(server.config.root, "index.html"), "utf8");
        const html = await server.transformIndexHtml(route, renderPublicRouteHtml(shell, route));
        response.statusCode = 200;
        response.setHeader("Content-Type", "text/html; charset=utf-8");
        response.setHeader("Content-Length", Buffer.byteLength(html));
        response.end(request.method === "HEAD" ? undefined : html);
      } catch (error) {
        next(error);
      }
    });
  };
  const installPreviewRouteDocuments = (server) => {
    server.middlewares.use((request, _response, next) => {
      const url = new URL(request.url || "/", "http://localhost");
      const route = url.pathname.replace(/\/+$/, "") || "/";
      if (routes.includes(route)) {
        request.url = `${route}/index.html${url.search}`;
      }
      next();
    });
  };
  return {
    name: "public-route-metadata",
    enforce: "post",
    configureServer: installDevRouteDocuments,
    configurePreviewServer: installPreviewRouteDocuments,
    generateBundle(_options, bundle) {
      const shellAsset = bundle["index.html"];
      if (!shellAsset || shellAsset.type !== "asset") throw new Error("Vite did not emit index.html");
      const shell = String(shellAsset.source);
      for (const route of routes) {
        this.emitFile({
          type: "asset",
          fileName: `${route.slice(1)}/index.html`,
          source: renderPublicRouteHtml(shell, route),
        });
      }
      this.emitFile({ type: "asset", fileName: NOT_FOUND_DOCUMENT, source: renderNotFoundHtml(shell) });
    },
  };
}
