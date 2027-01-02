// The pending legal directory and the release stamp travel with
// legalReleaseBundle.js. The web shell loads that module only where a pending
// declaration is read (legal acceptance, an invitation's terms, a release
// check), so the directory stays out of first paint. Native imports
// legalReleaseBundle.js directly. tests/first-paint-lazy-modules.test.js
// refuses a static import of it from the web shell.
const bundle = () => import("./legalReleaseBundle.js");

export async function loadBundledLegalReleaseFiles() {
  return (await bundle()).bundledLegalReleaseFiles();
}

/** @type {typeof import("./legalReleaseBundle.js").loadPublishedWebVersions} */
export async function loadPublishedWebVersions(...args) {
  return (await bundle()).loadPublishedWebVersions(...args);
}
