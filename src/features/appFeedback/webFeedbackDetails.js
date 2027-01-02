// area 3: what goes with the words from the website, shown on the form
// before sending: the screen, the website's version, the browser and its
// system, and the language. Read from the browser's own user-agent text and
// the build marker only: no address, storage, workspace or device identifier.
// The values are in the same English words for everyone, as on the phone, so
// the developers' list reads one way; the form shows them translated.
const APP_FEEDBACK_WEB_SCREEN = "Member voice";
export const DESKTOP_BROWSER = "Desktop browser";
export const MOBILE_BROWSER = "Phone or tablet browser";
export const UNKNOWN_BROWSER = "Unknown browser";
export const UNKNOWN_SYSTEM = "Unknown system";

function buildVersion(doc) {
  const sha = doc?.querySelector?.('meta[name="union-ground-build-sha"]')?.getAttribute("content") ?? "";
  return /^[0-9a-f]{7,40}$/u.test(sha) ? sha.slice(0, 12) : "web";
}

function browserName(ua) {
  // Edge and Opera also name Chrome, earlier in the text, so they go first.
  const named = /\b(Edg|OPR)\/(\d+)/u.exec(ua) ?? /\b(Firefox|Chrome)\/(\d+)/u.exec(ua);
  if (named) return `${({ Edg: "Edge", OPR: "Opera" })[named[1]] ?? named[1]} ${named[2]}`;
  const safari = /Version\/(\d+(?:\.\d+)?).*Safari/u.exec(ua);
  return safari ? `Safari ${safari[1]}` : UNKNOWN_BROWSER;
}

function systemName(ua) {
  const windows = /Windows NT ([\d.]+)/u.exec(ua);
  if (windows) return `Windows NT ${windows[1]}`;
  const android = /Android ([\d.]+)/u.exec(ua);
  if (android) return `Android ${android[1]}`;
  const ios = /(?:iPhone|iPad|CPU) OS ([\d_]+)/u.exec(ua);
  if (ios) return `iOS ${ios[1].replaceAll("_", ".")}`;
  const mac = /Mac OS X ([\d_.]+)/u.exec(ua);
  if (mac) return `macOS ${mac[1].replaceAll("_", ".")}`;
  if (/CrOS/u.test(ua)) return "ChromeOS";
  if (/Linux/u.test(ua)) return "Linux";
  return UNKNOWN_SYSTEM;
}

export function webFeedbackDetails(lang, { navigator: nav = globalThis.navigator, document: doc = globalThis.document } = {}) {
  const ua = typeof nav?.userAgent === "string" ? nav.userAgent : "";
  return {
    screen: APP_FEEDBACK_WEB_SCREEN,
    platform: "web",
    appVersion: buildVersion(doc),
    device: /Mobile|Android|iPhone|iPad/u.test(ua) ? MOBILE_BROWSER : DESKTOP_BROWSER,
    system: systemName(ua),
    browser: browserName(ua),
    language: lang === "es" ? "es" : "en",
  };
}

/** Every detail that is sent, so a new one cannot be left out. */
export function sameDetails(a, b) {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => a[key] === b[key]);
}
