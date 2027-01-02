// A failed sign-in names the browser and the
// device it came from ("Chrome 138 on Windows"), not the raw user-agent
// string, which wrapped over three lines per row. The raw string stays one
// click away for anyone who needs it. A string this cannot read returns
// null, and the caller shows the raw string as before.

// Order matters: Edge, Opera and Samsung Internet also say "Chrome", and
// Chrome also says "Safari".
const BROWSERS = [
  ["Edge", /\b(?:Edg|EdgA|EdgiOS)\/(\d+)/u],
  ["Opera", /\b(?:OPR|OPiOS)\/(\d+)/u],
  ["Samsung Internet", /\bSamsungBrowser\/(\d+)/u],
  ["Firefox", /\b(?:Firefox|FxiOS)\/(\d+)/u],
  ["Chrome", /\b(?:Chrome|CriOS)\/(\d+)/u],
  ["Safari", /\bVersion\/(\d+)(?:\.\d+)*(?: Mobile\/\w+)? Safari\//u],
];

const SYSTEMS = [
  ["iPhone", /\biPhone\b/u],
  ["iPad", /\biPad\b/u],
  ["Android", /\bAndroid\b/u],
  ["ChromeOS", /\bCrOS\b/u],
  ["Windows", /\bWindows\b/u],
  ["Mac", /\bMacintosh\b|\bMac OS X\b/u],
  ["Linux", /\bLinux\b/u],
];

export function parseUserAgent(value) {
  const raw = typeof value === "string" ? value.trim() : "";
  // Only a real user-agent string ("Name/1.0 ...") is parsed; text that is
  // already readable ("Safari on iPhone") is shown as it is.
  if (!raw || !/[A-Za-z]\/\d/u.test(raw)) return null;
  let browser = null;
  for (const [name, pattern] of BROWSERS) {
    const match = raw.match(pattern);
    if (match) { browser = { name, version: match[1] }; break; }
  }
  const system = SYSTEMS.find(([, pattern]) => pattern.test(raw))?.[0] ?? null;
  if (!browser && !system) return null;
  return { browser: browser?.name ?? null, version: browser?.version ?? null, system };
}

// t is the caller's translate function over the admin.loginInbox.device* keys.
export function userAgentLabel(value, t) {
  const parsed = parseUserAgent(value);
  if (!parsed) return null;
  const browser = parsed.browser ? [parsed.browser, parsed.version].filter(Boolean).join(" ") : "";
  if (browser && parsed.system) return t("admin.loginInbox.deviceOn", { browser, system: parsed.system });
  return browser || parsed.system;
}
