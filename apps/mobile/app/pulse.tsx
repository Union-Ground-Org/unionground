import { PinnedHeaderScreen } from '../src/components/PinnedHeader';
import PulseScreen from '../src/features/PulseScreen';
import { SavedPulseProvider } from '../src/features/SavedPulseCharts';
import { useNativeUi } from '../src/lib/useNativeUi';

// Campaign pulse moved off the dock; it opens from the Campaign tab and All tools.
export default function PulseRoute() {
  const { language, t } = useNativeUi();
  return <PinnedHeaderScreen screenName={t("Campaign pulse")} language={language}><SavedPulseProvider><PulseScreen /></SavedPulseProvider></PinnedHeaderScreen>;
}
