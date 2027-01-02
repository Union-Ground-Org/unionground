import { useNativeUi } from '../lib/useNativeUi';

// Feature-local copy keeps both languages together.
export function useStaffCaseWords() {
  const { language } = useNativeUi();
  return (en: string, es: string) => language === 'es' ? es : en;
}
