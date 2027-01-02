import { useMemo, useState } from "react";

// Keep a lost choice with the draft until its save finishes. Restore
// it as state alongside the words: if the answer came while away, the blank
// first render must not consume the loss before the restored form is shown.
export function useChoiceLoss() {
  const [lost, restore] = useState(/** @type {string|null} */ (null));
  return useMemo(() => ({
    lost,
    restore,
    /** @param {string|null|undefined} choice @param {boolean} gone @param {boolean} waits */
    went(choice, gone, waits) {
      if (waits) {
        if (gone && choice && choice !== lost) restore(choice);
        return false;
      }
      if (lost) restore(null);
      return Boolean(choice) && (gone || choice === lost);
    },
  }), [lost]);
}
