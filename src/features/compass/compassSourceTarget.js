// UX-UG-COMPASS-CITATIONS-CANNOT-BE-OPENED-20261109 (#7701).
// A Compass source opens only when its id and kind already name a record
// this viewer can read. The answer payload's id and kind are enough; a
// source with no in-app home stays plain text.

const OPEN_KINDS = {
  rights: "rights",
  faq: "rights",
  knowledge: "rights",
  "knowledge-article": "rights",
  resource: "rights",
  article: "rights",
};

function sourceSlug(id) {
  return id.startsWith("kb:") ? id.slice(3) : id;
}

function compassArticleMatch(articles, id) {
  const slug = sourceSlug(id);
  const list = Array.isArray(articles) ? articles : [];
  return list.find((item) => item && (item.slug === slug || item.id === id || item.slug === id)) || null;
}

export function compassSourceTarget(source, articles = []) {
  const id = String(source?.id || "").trim();
  const kind = String(source?.kind || "").trim().toLowerCase().replace(/[\s_]+/g, "-");
  const view = OPEN_KINDS[kind];
  if (!id || !view) return null;
  const article = compassArticleMatch(articles, id);
  if (!article) return null;
  const slug = article.slug || sourceSlug(id);
  return {
    view,
    path: "/m/rights",
    focus: { view, compassSource: true, sourceId: id, slug },
    article,
  };
}

// A figure read from the public union directory names the page it is
// on (api/_lib/compassUnionFacts.js): the union's own listing, or the search
// for the forms filed under a listing. Only these two shapes make a link.
const DIRECTORY_KEY = /^(?:union|union-forms):(olms-[0-9]{1,9}|ug-[a-z0-9]{10})$/u;
export function compassDirectoryPath(source) {
  const id = String(source?.id || "");
  const key = DIRECTORY_KEY.exec(id)?.[1];
  const title = String(source?.title || "").trim();
  if (source?.kind === "union_directory" && key && id.startsWith("union:")) return `/unions?${new URLSearchParams({ org: key })}`;
  // The search takes 80 characters; a longer name opens the listing instead.
  if (source?.kind === "union_forms" && key && id.startsWith("union-forms:")) {
    return title.length >= 2 && title.length <= 80
      ? `/unions/resources?${new URLSearchParams({ q: title, kind: "form", place: "all" })}`
      : `/unions?${new URLSearchParams({ org: key })}`;
  }
  return null;
}

export function compassArticleForFocus(articles, focus) {
  if (!focus?.compassSource) return null;
  const id = String(focus.sourceId || focus.slug || "").trim();
  if (!id) return null;
  return compassArticleMatch(articles, id);
}
