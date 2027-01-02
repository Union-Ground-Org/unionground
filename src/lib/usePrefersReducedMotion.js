import { useSyncExternalStore } from "react";
import { prefersReducedMotion, subscribeReducedMotion } from "./reducedMotion.js";

// The hook half of the website's one Reduce Motion helper (standards
// list 2.10): every animated component reads it, and it follows the setting
// live. The plain half, for modules that are not components, is
// src/lib/reducedMotion.js.
const readReduced = () => prefersReducedMotion();
const readReducedStill = () => prefersReducedMotion({ fallback: true });
const serverMoving = () => false;
const serverStill = () => true;

/**
 * True while the visitor asks for reduced motion. With `{ fallback: true }`
 * the answer is "reduced" wherever the browser cannot say, including the
 * server render.
 */
export function usePrefersReducedMotion({ fallback = false } = {}) {
  return useSyncExternalStore(
    subscribeReducedMotion,
    fallback ? readReducedStill : readReduced,
    fallback ? serverStill : serverMoving,
  );
}
