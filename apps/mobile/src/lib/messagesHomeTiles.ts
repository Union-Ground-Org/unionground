// The row of tiles on the phone's Messages home (#13582; standards 4.1,
// Messages, the Sections line). They draw one row
// under search: Catch up, Threads, Later, Drafts, each a count
// over its name. Four records add one tile each:
//   catchUp #13572 Catch up: unread conversations, one card at a time
//   threads #13574 Threads: reply threads with unread replies
//   later #13582 Later: saved messages in progress
//   drafts #13573 Drafts and sent: drafts, scheduled and sent
// A tile shows only when its function is built and the person, in the role
// they wear, can use it (W1, W13): its source returns null otherwise. With no
// tile the row draws nothing at all.

export type MessagesTileKey = 'catchUp' | 'threads' | 'later' | 'drafts';

/** The drawn order, whatever order the sources are listed in. */
export const MESSAGES_TILE_ORDER: readonly MessagesTileKey[] = ['catchUp', 'threads', 'later', 'drafts'];

/**
 * A tile's count: a number once read, `loading` while it is read, `failed` when
 * it could not be read. Standards 3.3: a tile that opens a breakdown keeps a
 * dash for a figure it could not read, never a zero.
 */
export type MessagesTileCount = number | 'loading' | 'failed';

export type MessagesTile = {
  key: MessagesTileKey;
  /** The tile's name in the person's language. */
  label: string;
  count: MessagesTileCount;
  /** What a screen reader says for a read count, such as "2 in progress". Defaults to the number. */
  spokenCount?: string;
  onPress: () => void;
};

export const MESSAGES_TILE_DASH = '–';

function readCount(count: MessagesTileCount): number | null {
  return typeof count === 'number' && Number.isInteger(count) && count >= 0 ? count : null;
}

/** The tiles to draw: one per key (the first source wins), in the drawn order. */
export function shownMessagesTiles(tiles: readonly (MessagesTile | null | undefined)[]): MessagesTile[] {
  const byKey = new Map<MessagesTileKey, MessagesTile>();
  for (const tile of tiles) {
    if (tile && MESSAGES_TILE_ORDER.includes(tile.key) && !byKey.has(tile.key)) byKey.set(tile.key, tile);
  }
  return MESSAGES_TILE_ORDER.flatMap((key) => {
    const tile = byKey.get(key);
    return tile ? [tile] : [];
  });
}

/** The figure drawn over the name: the count, a dash when it could not be read, nothing while it loads. */
export function messagesTileCountText(count: MessagesTileCount): string {
  if (count === 'loading') return '';
  const value = readCount(count);
  // A count that is not a whole number of things is not a reading: a dash, never a wrong figure.
  return value === null ? MESSAGES_TILE_DASH : String(value);
}

type Translate = (key: 'Loading' | 'count could not be loaded') => string;

/** The tile's spoken name: its label, then its count, or why there is none. */
export function messagesTileAccessibilityLabel(tile: MessagesTile, t: Translate): string {
  if (tile.count === 'loading') return `${tile.label}, ${t('Loading')}`;
  const value = readCount(tile.count);
  if (value === null) return `${tile.label}, ${t('count could not be loaded')}`;
  return `${tile.label}, ${tile.spokenCount ?? String(value)}`;
}
