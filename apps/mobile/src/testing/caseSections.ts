import { press, reachable } from './reactNativeStandIn';

// The phone case screen shows one section at a time (Status, Timeline,
// Evidence, Safety; or Overview, Steps, Files, Tools). A suite that works a
// card opens the card's section first, as a person would.

/** The names on the case screen's section switch, in order. */
export function caseSectionNames(container: Element): string[] {
  return segments(container).map((segment) => segment.getAttribute('aria-label') ?? '');
}

/** The name of the section on screen, or null while the switch is not drawn. */
export function shownCaseSection(container: Element): string | null {
  return segments(container).find((segment) => segment.getAttribute('aria-selected') === 'true')?.getAttribute('aria-label') ?? null;
}

/**
 * Opens the section with one of these names (its English or its Spanish one).
 * Answers false when the switch does not offer it.
 */
export async function openCaseSection(container: Element, ...names: string[]): Promise<boolean> {
  const segment = segments(container).find((candidate) => names.includes(candidate.getAttribute('aria-label') ?? ''));
  if (!segment) return false;
  await press(segment);
  return true;
}

function segments(container: Element): Element[] {
  const list = container.querySelector('[data-testid="case-sections"]');
  return list && reachable(list) ? [...list.querySelectorAll('[role="button"]')] : [];
}
