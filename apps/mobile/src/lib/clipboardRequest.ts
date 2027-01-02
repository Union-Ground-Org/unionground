// RN 0.86.3 still registers its public, deprecated Clipboard module on both
// platforms. Resolve it only on an explicit press: a future build without it
// must keep the reader usable. This path never reads the clipboard, and the
// void write acknowledges only a request, never a verified native result.
export type CopyRequest = { ok: true } | { ok: false; error: unknown };
export function requestWordsCopy(words: string): CopyRequest {
  if (!words.trim()) return { ok: false, error: new Error('No displayed words') };
  try {
    const host: unknown = require('react-native');
    if (typeof host !== 'object' || host === null || !('Clipboard' in host)) return { ok: false, error: new Error('Clipboard module unavailable') };
    const clipboard = host.Clipboard;
    if (typeof clipboard !== 'object' || clipboard === null || !('setString' in clipboard) || typeof clipboard.setString !== 'function') return { ok: false, error: new Error('Clipboard write unavailable') };
    clipboard.setString(words);
    return { ok: true };
  } catch (error) { return { ok: false, error }; }
}
