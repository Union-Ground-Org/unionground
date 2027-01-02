// The build's brand. plugins/babel-brand-name.js replaces the identifier
// below with the resolved brand at build time (its name, whether this is an
// official Union Ground LLC build, the official service's hosts and, in an
// official build only, the official mark). Without that plugin (unit tests)
// the app is an unbranded development build.
import phoneApp from '../../../../config/phone-app-name.json';
import { applyBrandName, applyPhoneAppName } from '../../../../src/lib/shared-core/brand.js';
import { parsePhoneBrand } from './brandPolicy';

declare const __UNIONGROUND_PHONE_BRAND__: unknown;

const injected = typeof __UNIONGROUND_PHONE_BRAND__ === 'undefined' ? undefined : __UNIONGROUND_PHONE_BRAND__;

export const phoneBrand = parsePhoneBrand(injected);

/**
 * A text from a data file (JSON), which the plugin does not read, in the name
 * the plugin gave the same words in the code. Without the plugin it is as written.
 */
export function inBuildName(text: string): string {
  if (injected === undefined) return text;
  return phoneBrand.official ? applyPhoneAppName(text, phoneApp) : applyBrandName(text, phoneBrand.name);
}

export { ATTRIBUTION_NOTICE, OFFICIAL_SERVICE_LABEL, operatorPageUrl, showsOfficialServiceMark } from './brandPolicy';
