import { DEFAULT_LANGUAGE, isShippedLanguage } from '../../../../src/lib/languages.js';
import { mobileRegionalLocale } from './organizationRegionalFormats';
import { useApp } from '../state/AppProvider';
import { nativeCatalogLabel, nativeUiText, type NativeLanguage } from './nativeUiCopy';
import { storeDemoLanguage } from './storeDemoCopy';

export function useNativeUi() {
  return useUiText((saved) => isShippedLanguage(saved) ? saved as NativeLanguage : DEFAULT_LANGUAGE);
}

// For a screen that also opens before sign-in (the legal pages): the member's
// saved language, else the phone's own, as Welcome and Sign in choose (#15648).
export function useSignedOutNativeUi() {
  return useUiText(storeDemoLanguage);
}

function useUiText(choose: (saved: string | null | undefined) => NativeLanguage) {
  // A session check clears the profile. Until it is read again, the signed-in
  // person's last known language stands in (null once signed out).
  const { memberLanguage, dashboard, privacyCoverLanguage, regionalFormats } = useApp();
  const language = choose(memberLanguage ?? dashboard?.member?.language ?? privacyCoverLanguage);
  const locale = mobileRegionalLocale(language, regionalFormats);
  return {
    language,
    locale,
    regionalFormats,
    t: nativeUiText(language),
    catalogLabel: (label: string) => nativeCatalogLabel(language, label),
  };
}
