import { type PropsWithChildren, type ReactElement } from 'react';
import { useWindowDimensions } from 'react-native';
import { pairedCardsReach } from '../lib/pairedCards';
import { useReadingFrame, useWindowEdges, useWindowMetrics } from '../lib/readingRegions';
import { AdaptiveCards } from './AdaptiveCards';

type PairedCardsProps = PropsWithChildren<{ pairOnly?: ReactElement['type'] }>;

/**
 * Independent cards shown two to a row where the phone has room for both
 * (option 3A of the Duo layout page), in their reading order: left, then
 * right, then the next row, so VoiceOver reads them as before. A card that
 * draws nothing leaves no hole. Children keep their place in the tree whether
 * paired or stacked, so a draft or focus survives rotation and unfolding.
 * For sectioned lists, pairOnly leaves other elements on their own row.
 * An open Android foldable pairs them too; an ordinary phone never has the width.
 */
export function PairedCards({ children, pairOnly }: PairedCardsProps) {
  // The same width Screen centres its readable column in, and the same text
  // scale AdaptiveCards pairs at.
  const { width } = useWindowMetrics();
  const { fontScale } = useWindowDimensions();
  const insets = useWindowEdges();
  const readingFrame = useReadingFrame();
  const available = readingFrame?.contentWidth ?? Math.max(0, width - insets.left - insets.right);
  const reach = pairedCardsReach(available, fontScale);
  return <AdaptiveCards reach={reach} pairOnly={pairOnly}>{children}</AdaptiveCards>;
}
