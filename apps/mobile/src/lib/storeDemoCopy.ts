import { DEFAULT_LANGUAGE, isShippedLanguage } from '../../../../src/lib/languages.js';
import { nativeUiText, type NativeLanguage, type NativeUiText } from './nativeUiCopy';

// The phone's own language, for the signed-out sign-in screen where no member
// language is saved yet. Hermes reports the device locale through Intl.
export function deviceLanguage(): NativeLanguage {
  try {
    // The tag's language part ("es" of "es-MX"), when it is a shipped language.
    const code = Intl.DateTimeFormat().resolvedOptions().locale.split(/[-_]/)[0]?.toLowerCase();
    return isShippedLanguage(code) ? code as NativeLanguage : DEFAULT_LANGUAGE;
  } catch {
    return DEFAULT_LANGUAGE;
  }
}

// The demo's entry and exit speak English and Spanish: the member's saved
// language once the demo persona's profile is read, the phone's before that.
export function storeDemoLanguage(memberLanguage: string | null | undefined, device: () => NativeLanguage = deviceLanguage): NativeLanguage {
  return isShippedLanguage(memberLanguage) ? memberLanguage as NativeLanguage : device();
}

export function storeDemoText(memberLanguage: string | null | undefined, device: () => NativeLanguage = deviceLanguage): NativeUiText {
  return nativeUiText(storeDemoLanguage(memberLanguage, device));
}
