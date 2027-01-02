// The Android live region (accessibilityLiveRegion) a rendered element was
// given, read from the props of the components that rendered it: the
// stand-in host elements do not carry the prop. Undefined when none was set.
type PropsFiber = { memoizedProps?: { accessibilityLiveRegion?: string }; stateNode?: unknown; return?: PropsFiber | null };

export function liveRegionOf(element: Element | null | undefined): string | undefined {
  if (!element) return undefined;
  const key = Object.keys(element).find((name) => name.startsWith('__reactFiber$'));
  const host = key ? (element as Element & Record<string, PropsFiber>)[key] : null;
  for (let fiber: PropsFiber | null = host ?? null; fiber; fiber = fiber.return ?? null) {
    if (fiber !== host && fiber.stateNode instanceof HTMLElement) break;
    const region = fiber.memoizedProps?.accessibilityLiveRegion;
    if (region !== undefined) return region;
  }
  return undefined;
}
