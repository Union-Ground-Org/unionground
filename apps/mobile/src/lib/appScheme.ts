// The app's own link scheme. plugins/babel-brand-name.js writes the build's own
// scheme into every "unionground://" of the app's code, so the scheme is always
// read from here and never written without the two slashes.
const APP_LINK_START = 'unionground://';

/** As URL.protocol gives it, with the colon. */
export const APP_LINK_PROTOCOL = APP_LINK_START.slice(0, -2);
/** As expo-linking gives it, without the colon. */
export const APP_LINK_SCHEME = APP_LINK_START.slice(0, -3);
