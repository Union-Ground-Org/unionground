import { useEffect, useState } from 'react';

import { useAppActive } from '../state/useAppActive';

/**
 * Moves once a minute while the app is in use. A vote that closes or an
 * appointment that ends then leaves the page on time without reading anything.
 */
export function useMinute(): number {
  const active = useAppActive();
  const [minute, setMinute] = useState(0);
  useEffect(() => {
    if (!active) return undefined;
    const timer = setInterval(() => setMinute((value) => value + 1), 60_000);
    return () => clearInterval(timer);
  }, [active]);
  return minute;
}
