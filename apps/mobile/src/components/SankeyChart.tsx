import { useState } from 'react';
import { View } from 'react-native';
import Svg, { Path, Rect, Text as SvgText } from 'react-native-svg';

import { Body, Button, Heading } from './ui';
import { arrivalLength, lineProgress } from '../lib/chartArrival';
import { layoutSankey, sankeyRibbon, type SankeyModel } from '../lib/sankeyShared';
import { sankeyChartCopy, sankeySummaryText } from '../lib/sankeyChartCopy';
import { useChartArrival } from '../lib/useChartArrival';
import { useNativeUi } from '../lib/useNativeUi';
import { useTheme } from '../theme/ThemeProvider';
import { chartPalette } from '../theme/chartPalette';

// The Sankey chart on the phone (#13244; standards list 2.11), the website's
// twin (src/components/charts/SankeyChart.jsx) from the same figures and
// layout, with the same words held as native copy (sankeyChartCopy.ts): flows from the groups on the left to the groups on the right,
// each as wide as its count, the left groups in the series colours in order,
// the names and numbers in ink. A person picks Table or Sankey; a flow under
// the small-group floor is listed as Hidden with its reason. The flows grow
// out from the left once, and hold still under Reduce Motion.

const WIDTH = 320;
const NODE = 8;

type Props = { model: SankeyModel; arrivalKey: string; title?: string; initialKind?: 'table' | 'sankey' };

export function SankeyChart({ model, arrivalKey, title, initialKind = 'table' }: Props) {
  const { language } = useNativeUi();
  const theme = useTheme();
  const palette = chartPalette(theme);
  const copy = sankeyChartCopy(language);
  const heading = title ?? copy.title;
  const [kind, setKind] = useState<'table' | 'sankey'>(initialKind);
  const table = kind === 'table' || !model.links.length;
  const { ref, elapsed } = useChartArrival(table ? null : arrivalKey, arrivalLength({ line: true }));
  const number = new Intl.NumberFormat(language);

  // Tooling ledger 1573: a chart that would let a small flow be worked out
  // from the totals beside it is not drawn.
  if (model.withheld) {
    return <View style={{ gap: 6 }}>
      <Heading level={3}>{heading}</Heading>
      <Body muted>{copy.withheld(model.floor)}</Body>
    </View>;
  }

  if (!model.links.length && !model.hidden.length) {
    return <View style={{ gap: 6 }}>
      <Heading level={3}>{heading}</Heading>
      <Body muted>{copy.empty}</Body>
    </View>;
  }

  const height = Math.max(140, Math.max(model.sources.length, model.targets.length, 1) * 36);
  const layout = layoutSankey(model, { height, gap: 16 });
  const reach = lineProgress(elapsed);
  const hiddenLines = model.hidden.map((flow) => <Body key={`${flow.from}\u0000${flow.to}`} muted>{`${copy.flow(flow.from, flow.to)}: ${copy.hiddenReason(model.floor)}`}</Body>);

  return <View style={{ gap: 10 }}>
    <Heading level={3}>{heading}</Heading>
    {model.links.length ? <View accessibilityRole="radiogroup" accessibilityLabel={copy.chartType} style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
      {(['table', 'sankey'] as const).map((option) => <Button key={option} label={copy.kinds[option]} variant="quiet" selected={kind === option} onPress={() => setKind(option)} />)}
    </View> : <Body muted>{copy.allHidden(model.floor)}</Body>}
    {table ? <View style={{ gap: 6 }}>
      {model.links.map((link) => <Body key={`${link.from}\u0000${link.to}`}>{`${copy.flow(link.from, link.to)}: ${number.format(link.value)}`}</Body>)}
      {hiddenLines}
    </View> : <View ref={ref} style={{ gap: 6 }}>
      <View accessible accessibilityRole="image" accessibilityLabel={`${heading}. ${copy.kind}. ${sankeySummaryText(model, language)}`} style={{ width: '100%', aspectRatio: WIDTH / height }}>
        <Svg width="100%" height="100%" viewBox={`0 0 ${WIDTH} ${height}`}>
          {layout.links.map((link) => <Path key={`${link.from}\u0000${link.to}`} d={sankeyRibbon(link, NODE, NODE + (WIDTH - 2 * NODE) * reach)} fill={palette[link.source % palette.length]} fillOpacity={0.42} />)}
          {layout.sources.map((node, index) => <Rect key={`from-${node.label}`} x={0} width={NODE} y={node.y0} height={Math.max(1, node.y1 - node.y0)} fill={palette[index % palette.length]} />)}
          {layout.targets.map((node) => <Rect key={`to-${node.label}`} x={WIDTH - NODE} width={NODE} y={node.y0} height={Math.max(1, node.y1 - node.y0)} fill={theme.mutedForeground} />)}
          {/* Each label twice: a halo in the card's colour under the ink, so the words stay readable over a flow. */}
          {[true, false].flatMap((halo) => [
            ...layout.sources.map((node) => <SvgText key={`from-label-${halo}-${node.label}`} x={NODE + 4} y={(node.y0 + node.y1) / 2 + 4} fontSize={11} fontWeight="600"
              fill={halo ? theme.card : theme.foreground} stroke={halo ? theme.card : undefined} strokeWidth={halo ? 3 : 0}>{`${node.label} ${number.format(node.value)}`}</SvgText>),
            ...layout.targets.map((node) => <SvgText key={`to-label-${halo}-${node.label}`} x={WIDTH - NODE - 4} y={(node.y0 + node.y1) / 2 + 4} fontSize={11} fontWeight="600" textAnchor="end"
              fill={halo ? theme.card : theme.foreground} stroke={halo ? theme.card : undefined} strokeWidth={halo ? 3 : 0}>{`${node.label} ${number.format(node.value)}`}</SvgText>),
          ])}
        </Svg>
      </View>
      {hiddenLines}
    </View>}
  </View>;
}
