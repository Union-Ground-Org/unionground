// Record 12881 (U02-73, U02-78): a failed sign-in names the browser and device
// instead of printing the raw user-agent string.
import { describe, expect, it } from "vitest";
import { parseUserAgent, userAgentLabel } from "../src/lib/userAgentLabel.js";
import { t } from "../src/lib/i18n.js";

// The same strings the seeded organization stores (scripts/tamarack/content/admin-text.mjs).
const WINDOWS_CHROME = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0 Safari/537.36";
const IPHONE_SAFARI = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Mobile/15E148 Safari/604.1";
const MAC_SAFARI = "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_6) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15";
const WINDOWS_EDGE = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0";
const ANDROID_FIREFOX = "Mozilla/5.0 (Android 15; Mobile; rv:133.0) Gecko/133.0 Firefox/133.0";

describe("userAgentLabel", () => {
  it.each([
    ["en", WINDOWS_CHROME, "Chrome 138 on Windows"],
    ["en", IPHONE_SAFARI, "Safari 18 on iPhone"],
    ["en", MAC_SAFARI, "Safari 18 on Mac"],
    ["en", WINDOWS_EDGE, "Edge 131 on Windows"],
    ["en", ANDROID_FIREFOX, "Firefox 133 on Android"],
    ["es", WINDOWS_CHROME, "Chrome 138 en Windows"],
  ])("names the browser and device in %s", (lang, raw, label) => {
    expect(userAgentLabel(raw, (key, vars) => t(lang, key, vars))).toBe(label);
  });

  it("leaves readable text and unknown strings alone", () => {
    const translate = (key, vars) => t("en", key, vars);
    expect(userAgentLabel("Safari on iPhone", translate)).toBeNull();
    expect(userAgentLabel("", translate)).toBeNull();
    expect(userAgentLabel(null, translate)).toBeNull();
    expect(parseUserAgent("curl/8.7.1")).toBeNull();
  });
});
