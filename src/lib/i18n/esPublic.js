// The Spanish a signed-out page needs.
//
// A production build replaces this file with the words the public pages can
// name (scripts/lib/public-spanish.mjs), so /privacy in Spanish does not fetch
// the member app's words. The dev server and the tests have the whole
// catalogue here. No strings are kept in this file: edit them in the area
// modules, as before. loadPublicLanguage in ../i18n.js loads it.
export { spanishCatalogue as publicSpanishCatalogue } from "./es.js";
