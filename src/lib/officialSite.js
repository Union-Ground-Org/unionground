// What the official Union Ground site prints about itself: the company that
// operates it, its mailboxes and its social accounts (config/official-domains.json,
// publicSite). The build hands it to official builds only
// (scripts/lib/brand-vite-plugin.mjs), so a copy never shows the company's
// contacts, its free pilot or its press kit. null everywhere else, and in tests.
const injected = typeof __UNIONGROUND_OFFICIAL_SITE__ === "undefined" ? null : __UNIONGROUND_OFFICIAL_SITE__;

export const OFFICIAL_SITE = injected ? Object.freeze(injected) : null;
