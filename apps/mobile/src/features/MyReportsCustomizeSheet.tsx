// Record #13856, line 1: Customize (hide and reorder cards) and Build a chart
// for My reports, in the apps' shared bottom sheet with rows (the record's
// "apps' shared parts"). Every change saves the person's layout, the same one
// the website keeps, so a card hidden on the phone is hidden on the website.
import { type RefObject } from 'react';
import { StyleSheet, View, type View as NativeView } from 'react-native';

import { BottomSheet } from '../components/BottomSheet';
import { DisabledStateBoundary } from '../components/DisabledStateBoundary';
import { SwitchControl } from '../components/SwitchControl';
import { Text } from '../components/Text';
import { Button } from '../components/ui';
import { CHART_KINDS, fill, type BuilderMetric, type ChartKind, type ChartRange, type MyReportsLanguage } from '../lib/myReportsCards';
import { useTheme } from '../theme/ThemeProvider';
import type { LayoutState } from './useMyReports';
import { spacing } from '../theme/tokens';
import { typeface } from '../theme/typeface';

type SheetWord = 'title' | 'cards' | 'show' | 'moveUp' | 'moveDown' | 'deleteChart' | 'buildTitle' | 'buildSub' | 'metric' | 'chart' | 'addChart' | 'noMetric'
  | 'saving' | 'loadingLayout' | 'loadingFigures' | 'unreadable' | 'saveFailed' | 'customLimit' | 'firstCard' | 'lastCard';
type SheetCopy = Readonly<Record<SheetWord, string>> & { readonly kinds: Record<ChartKind, string>; readonly metrics: Record<BuilderMetric, string> };
const SHEET_COPY: Readonly<Record<MyReportsLanguage, SheetCopy>> = {
  en: {
    title: 'Customize', cards: 'Your cards', show: 'Show {title}', moveUp: 'Move {title} up', moveDown: 'Move {title} down',
    deleteChart: 'Delete {title} permanently', buildTitle: 'Build a chart',
    buildSub: 'Pick a metric and a chart type. It lands at the end of your cards.',
    metric: 'Metric', chart: 'Chart', addChart: 'Add chart',
    kinds: { spark: 'Bars over time', rows: 'Breakdown', stat: 'Big number' },
    metrics: { actions: 'Actions', votes: 'Votes', hours: 'Workload' },
    noMetric: 'There is nothing to chart yet. A chart needs actions, votes or workload on your record.',
    saving: 'Saving your layout.', loadingLayout: 'Your saved layout is still loading.', loadingFigures: 'Your figures are still loading.', unreadable: 'Your saved layout could not be read, so changes cannot be saved now. Open My reports again to try.',
    saveFailed: 'We couldn’t confirm that your report layout was saved. Open My reports again and make your changes again if needed.',
    customLimit: 'You have the most custom charts a layout can keep (25). Delete one to add another.',
    firstCard: 'This card is already first.', lastCard: 'This card is already last.',
  },
  es: {
    title: 'Personalizar', cards: 'Tus tarjetas', show: 'Mostrar {title}', moveUp: 'Mover {title} hacia arriba', moveDown: 'Mover {title} hacia abajo',
    deleteChart: 'Eliminar {title} permanentemente', buildTitle: 'Crea una gráfica',
    buildSub: 'Elige una métrica y un tipo de gráfica. Se añade al final de tus tarjetas.',
    metric: 'Métrica', chart: 'Gráfica', addChart: 'Añadir gráfica',
    kinds: { spark: 'Barras en el tiempo', rows: 'Desglose', stat: 'Número grande' },
    metrics: { actions: 'Acciones', votes: 'Votos', hours: 'Carga' },
    noMetric: 'Todavía no hay nada para graficar. Una gráfica necesita acciones, votos o carga de trabajo en tu historial.',
    saving: 'Guardando tus tarjetas.', loadingLayout: 'Tu diseño guardado todavía se está cargando.', loadingFigures: 'Tus cifras todavía se están cargando.', unreadable: 'No se pudo leer tu diseño guardado, así que ahora no se pueden guardar cambios. Abre Mis informes de nuevo para intentarlo.',
    saveFailed: 'No pudimos confirmar que se guardaron los cambios en tus informes. Abre Mis informes de nuevo y vuelve a hacer los cambios si es necesario.',
    customLimit: 'Ya tienes la cantidad máxima de gráficas personalizadas (25). Elimina una para añadir otra.',
    firstCard: 'Esta tarjeta ya es la primera.', lastCard: 'Esta tarjeta ya es la última.',
  },
};

export type CustomizeCard = { key: string; title: string; hidden: boolean; custom: boolean };
export type ChartPick = { metric: BuilderMetric | null; kind: ChartKind; range: ChartRange };
export const CUSTOM_CHART_LIMIT = 25;

export function MyReportsCustomizeSheet({ open, onClose, returnFocusRef, language, cards, builderMetrics, customCount, pick, onPick, saving, saveFailed, layoutState, figuresLoading, onShow, onMove, onDelete, onAdd }: {
  open: boolean;
  onClose: () => void;
  returnFocusRef?: RefObject<NativeView | null>;
  language: MyReportsLanguage;
  cards: readonly CustomizeCard[];
  builderMetrics: readonly BuilderMetric[];
  customCount: number;
  pick: ChartPick;
  onPick: (next: ChartPick) => void;
  saving: boolean;
  saveFailed: boolean;
  layoutState: LayoutState;
  // Ledger 1702: a move before every card is read would order only some of them.
  figuresLoading: boolean;
  onShow: (key: string, show: boolean) => void;
  onMove: (key: string, delta: number) => void;
  onDelete: (key: string) => void;
  onAdd: () => void;
}) {
  const theme = useTheme();
  const copy = SHEET_COPY[language];
  const locked = layoutState === 'unreadable' ? copy.unreadable : layoutState === 'loading' ? copy.loadingLayout : figuresLoading ? copy.loadingFigures : null;
  const metric = pick.metric && builderMetrics.includes(pick.metric) ? pick.metric : builderMetrics[0] ?? null;
  const addReason = locked ?? (metric === null ? copy.noMetric : customCount >= CUSTOM_CHART_LIMIT ? copy.customLimit : undefined);
  const choices = <K extends string>(title: string, keys: readonly K[], labels: Record<K, string>, selected: K | null, choose: (key: K) => void) => (
    <View style={styles.section}>
      <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.mutedForeground }]}>{title}</Text>
      <View style={styles.choices}>
        {keys.map((key) => <Button fitWords keepPill key={key} label={labels[key]} variant="secondary" selected={selected === key} onPress={() => choose(key)} />)}
      </View>
    </View>
  );
  return (
    <BottomSheet open={open} onClose={onClose} title={copy.title} returnFocusRef={returnFocusRef} testID="my-reports-customize">
      {saveFailed ? <Text accessibilityRole="alert" style={[styles.note, { color: theme.destructive }]}>{copy.saveFailed}</Text> : null}
      {locked ? <Text style={[styles.note, { color: theme.mutedForeground }]}>{locked}</Text> : null}
      <View style={styles.section}>
        <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.mutedForeground }]}>{copy.cards}</Text>
        {cards.map((card, index) => (
          <View key={card.key} style={[styles.row, { borderBottomColor: theme.border }]}>
            <View style={styles.rowHead}>
              <Text style={[styles.rowText, { color: theme.foreground }]}>{card.title}</Text>
              {/* Ledger 1709: held while the layout or the figures load, while the layout cannot be read and while saving; the boundary says so to a screen reader. */}
              <DisabledStateBoundary disabled={Boolean(locked) || saving} accessibilityRole="switch" accessibilityLabel={`${fill(copy.show, { title: card.title })}, ${locked ?? copy.saving}`} checked={!card.hidden}>
                <SwitchControl value={!card.hidden} disabled={Boolean(locked)} busy={saving} accessibilityLabel={fill(copy.show, { title: card.title })} onValueChange={(show) => onShow(card.key, show)} />
              </DisabledStateBoundary>
            </View>
            <View style={styles.rowActions}>
              <Button label={fill(copy.moveUp, { title: card.title })} variant="secondary" disabled={Boolean(locked) || index === 0} disabledReason={locked ?? copy.firstCard} disabledReasonInline={false} busy={saving} onPress={() => onMove(card.key, -1)} />
              <Button label={fill(copy.moveDown, { title: card.title })} variant="secondary" disabled={Boolean(locked) || index === cards.length - 1} disabledReason={locked ?? copy.lastCard} disabledReasonInline={false} busy={saving} onPress={() => onMove(card.key, 1)} />
              {card.custom ? <Button label={fill(copy.deleteChart, { title: card.title })} variant="secondary" disabled={Boolean(locked)} disabledReason={locked ?? undefined} busy={saving} onPress={() => onDelete(card.key)} /> : null}
            </View>
          </View>
        ))}
      </View>
      <View style={styles.section}>
        <Text accessibilityRole="header" style={[styles.buildTitle, { color: theme.foreground }]}>{copy.buildTitle}</Text>
        <Text style={[styles.note, { color: theme.mutedForeground }]}>{copy.buildSub}</Text>
      </View>
      {builderMetrics.length ? choices(copy.metric, builderMetrics, copy.metrics, metric, (next) => onPick({ ...pick, metric: next })) : null}
      {choices(copy.chart, CHART_KINDS, copy.kinds, pick.kind, (kind) => onPick({ ...pick, kind }))}
      <Button label={copy.addChart} disabled={addReason !== undefined} disabledReason={addReason} busy={saving} onPress={onAdd} />
      {saving ? <Text accessibilityLiveRegion="polite" style={[styles.note, { color: theme.mutedForeground }]}>{copy.saving}</Text> : null}
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  section: { gap: spacing.sm, marginTop: spacing.md },
  sectionTitle: { ...typeface.controlStrong, fontSize: 13, lineHeight: 18 },
  buildTitle: { ...typeface.controlStrong },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  row: { gap: spacing.sm, paddingVertical: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth },
  rowHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md },
  rowText: { flex: 1, fontSize: 16, lineHeight: 22 },
  rowActions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  note: { fontSize: 14, lineHeight: 20 },
});
