import { useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';

import { PulseStrip } from '../components/PulseStrip';
import type { PulseCard } from '../lib/pulseCatalog';
import { pulseCardMatchesQuery, pulseCardsHaveChartSwitch, type PulseChartStyle } from '../lib/pulseStrip';
import { useNativeUi } from '../lib/useNativeUi';

/**
 * Shared Pulse strip state for Member, Steward and Leadership Pulse screens
 * (#13762, area 3): Search, This week toggle, and Columns / Trend switch.
 * Call `usePulseStrip` with the post-search, post-pagination drawn
 * cards so Columns/Trend is offered only when something drawn can switch.
 */
export function usePulseStripControls({
  ready,
  defaultWeekOpen,
}: {
  ready: boolean;
  defaultWeekOpen: boolean;
}) {
  const { locale, catalogLabel } = useNativeUi();
  const [focused, setFocused] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [weekOverride, setWeekOverride] = useState<boolean | null>(null);
  const [chartStyle, setChartStyle] = useState<PulseChartStyle>('columns');
  useFocusEffect(useCallback(() => {
    setFocused(true);
    return () => {
      setFocused(false);
      setSearchOpen(false);
      setQuery('');
      setWeekOverride(null);
      setChartStyle('columns');
    };
  }, []));

  const weekVisible = weekOverride ?? defaultWeekOpen;
  const toggleWeek = useCallback(() => {
    setWeekOverride((current) => !(current ?? defaultWeekOpen));
  }, [defaultWeekOpen]);
  const resetWeekOverride = useCallback(() => { setWeekOverride(null); }, []);
  const toggleSearch = useCallback(() => {
    setSearchOpen((current) => !current);
    setQuery('');
  }, []);
  const closeSearch = useCallback(() => {
    setSearchOpen(false);
    setQuery('');
  }, []);
  const clearSearch = useCallback(() => { setQuery(''); }, []);

  const filterCards = useCallback(
    (list: readonly PulseCard[]) => (
      query.trim() ? list.filter((card) => pulseCardMatchesQuery(card, query, locale, catalogLabel)) : [...list]
    ),
    [query, locale, catalogLabel],
  );

  return {
    ready,
    focused,
    searchOpen,
    toggleSearch,
    query,
    setQuery,
    closeSearch,
    clearSearch,
    weekVisible,
    toggleWeek,
    resetWeekOverride,
    chartStyle,
    setChartStyle,
    filterCards,
  };
}

export type PulseStripControls = ReturnType<typeof usePulseStripControls>;

/**
 * The Pulse controls for the exact cards drawn after filters, search and
 * pagination. Pulse is a screen of its own here, not a tab, so the screen
 * draws them itself.
 */
export function usePulseStrip(strip: PulseStripControls, drawnCards: readonly PulseCard[]) {
  const { catalogLabel } = useNativeUi();
  const showChartSwitch = useMemo(
    () => pulseCardsHaveChartSwitch(drawnCards, catalogLabel),
    [drawnCards, catalogLabel],
  );
  const { focused, ready, searchOpen, toggleSearch, weekVisible, toggleWeek, chartStyle, setChartStyle } = strip;
  return useMemo(() => (
    focused && ready ? (
      <PulseStrip
        searchOpen={searchOpen}
        onToggleSearch={toggleSearch}
        weekOpen={weekVisible}
        onToggleWeek={toggleWeek}
        chartStyle={chartStyle}
        showChartSwitch={showChartSwitch}
        onSelectChartStyle={setChartStyle}
      />
    ) : null
  ), [focused, ready, searchOpen, toggleSearch, weekVisible, toggleWeek, chartStyle, showChartSwitch, setChartStyle]);
}
