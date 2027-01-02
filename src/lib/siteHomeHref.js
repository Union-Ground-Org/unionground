import { DEFAULT_DEMO_ORIGIN, resolveAppSurface, sampleTourHref } from "./demoOrigin.js";
import { isShippedLanguage } from "./languages.js";
import { SAMPLE_SITE_ENTRY, SITE_HOME_LANGUAGE_QUERY } from "./siteHomeLanguage.js";

// The demo root is the public front door, in the reader's language.
export function demoSiteHomeHref(language) {
  return isShippedLanguage(language) ? `/?${SITE_HOME_LANGUAGE_QUERY}=${language}` : "/";
}

export function siteHomeHref(language) {
  return resolveAppSurface({ search: "" }) === "demo" ? demoSiteHomeHref(language) : "/";
}

export function localizedSampleTourHref(language) {
  const destination = sampleTourHref();
  if (destination !== DEFAULT_DEMO_ORIGIN || !isShippedLanguage(language)) return destination;
  return `${destination}${SAMPLE_SITE_ENTRY}&${SITE_HOME_LANGUAGE_QUERY}=${language}`;
}
