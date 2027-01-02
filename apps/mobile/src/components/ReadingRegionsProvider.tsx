import { requireNativeView, requireOptionalNativeModule } from 'expo';
import { type PropsWithChildren, useMemo, useState } from 'react';
import { Platform, StyleSheet, useWindowDimensions, type NativeSyntheticEvent, type ViewProps } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { createLoadedDirect, InboxOrigins, LoadedDirectRows, type OriginMap } from '../lib/inboxOrigin';
import '../lib/iconDensity';
import { TextDensityContext } from '../lib/textFace';
import { androidRegions, ReadingRegions, WindowEdges, WindowMetrics, type Regions } from '../lib/readingRegions';

type RegionProps = ViewProps & { onRegionsChange: (event: NativeSyntheticEvent<Regions>) => void };

const Sensor = requireOptionalNativeModule('ReadingRegions')
  ? requireNativeView<RegionProps>('ReadingRegions')
  : null;

export function ReadingRegionsProvider({ children }: PropsWithChildren) {
  const [sensed, setSensed] = useState<Regions | null>(null);
  const [origins] = useState<OriginMap>(() => new Map());
  const [loaded] = useState(createLoadedDirect);
  const edges = useSafeAreaInsets();
  const metrics = useWindowDimensions();
  const { width, height } = metrics;
  // The text cache needs a different key for each display AND system text
  // size. Android density is in steps of 1/160; reserve the fractional
  // part for the font scale. This number is a cache key, not a zoom factor.
  const textKey = Platform.OS === 'android' ? Math.round(metrics.scale * 160) + metrics.fontScale / 10 : undefined;
  const regions = useMemo(() => Platform.OS === 'android' ? androidRegions(sensed, width, height) : sensed, [sensed, width, height]);
  return (
    <ReadingRegions.Provider value={regions}>
      {Sensor ? <Sensor style={StyleSheet.absoluteFill} pointerEvents="none" accessible={false}
        accessibilityElementsHidden onRegionsChange={event => setSensed(event.nativeEvent)} /> : null}
      <InboxOrigins.Provider value={origins}>
        <LoadedDirectRows.Provider value={loaded}>
          <WindowMetrics.Provider value={metrics}>
            <WindowEdges.Provider value={edges}>
              <TextDensityContext.Provider value={textKey}>{children}</TextDensityContext.Provider>
            </WindowEdges.Provider>
          </WindowMetrics.Provider>
        </LoadedDirectRows.Provider>
      </InboxOrigins.Provider>
    </ReadingRegions.Provider>
  );
}
