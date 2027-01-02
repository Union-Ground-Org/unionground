// UX-UNIONGROUND-PHONE-AVATAR-INITIALS-CUT-OFF-20261223 (#15602): an avatar's
// circle or square keeps its size at every text size, so its initials grow
// only as far as they fit inside it. The words' box is taken at 0.95 em a
// letter (Public Sans SemiBold's W, its widest capital, measures under that)
// and 0.72 em tall (its capitals), and its corners stay one point inside the
// circle. A square of the same size holds the same letters with room to spare.
const LETTER_EM = 0.95;
const CAPITAL_EM = 0.72;

/** The largest text multiplier at which `initials` stay inside an avatar `size` points wide, never below 1. */
export function avatarTextScale(initials: string, size: number, fontSize: number): number {
  const letters = Math.max(1, [...initials].length);
  const reach = Math.hypot((letters * LETTER_EM) / 2, CAPITAL_EM / 2) * fontSize;
  return Math.max(1, (size / 2 - 1) / reach);
}
