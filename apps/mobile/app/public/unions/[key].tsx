import { useLocalSearchParams, useRouter } from 'expo-router';
import { PinnedHeaderScreen } from '../../../src/components/PinnedHeader';
import { useNativeUi } from '../../../src/lib/useNativeUi';
import { UnionCatalogScreen, useUnionCatalogCopy } from '../../../src/features/UnionCatalogScreen';

export default function PublicUnionProfileRoute() {
  const { key } = useLocalSearchParams<{ key?: string }>();
  const router = useRouter();
  const copy = useUnionCatalogCopy();
  const { language } = useNativeUi();
  return <PinnedHeaderScreen language={language} screenName={copy.title} onBack={() => router.canGoBack() ? router.back() : router.replace('/public/unions')}>
    <UnionCatalogScreen key={key} catalogKey={key ?? 'invalid'} />
  </PinnedHeaderScreen>;
}
