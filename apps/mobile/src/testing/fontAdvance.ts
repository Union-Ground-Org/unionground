// Real advances from the app's embedded fonts, for tests that model text layout
// (#14316 lays out button labels at their real Public Sans widths). The same
// parser as src/theme/typography.test.ts, which keeps its own copy: moving it
// out lowers that file's recorded type coverage, which the ratchet refuses.

// A word's advance in ems, from the file's own Windows Unicode cmap (format 4)
// and hmtx tables.
export function wordEms(bytes: Buffer, word: string): number {
  const tables = new Map<string, number>();
  for (let index = 0; index < bytes.readUInt16BE(4); index += 1) {
    const record = 12 + index * 16;
    tables.set(bytes.toString('latin1', record, record + 4), bytes.readUInt32BE(record + 8));
  }
  const [cmap, hmtx, hhea, head] = ['cmap', 'hmtx', 'hhea', 'head'].map((tag) => {
    const offset = tables.get(tag);
    if (offset === undefined) throw new Error(`missing ${tag} table`);
    return offset;
  }) as [number, number, number, number];
  let subtable = -1;
  for (let index = 0; index < bytes.readUInt16BE(cmap + 2); index += 1) {
    const record = cmap + 4 + index * 8;
    if (bytes.readUInt16BE(record) === 3 && bytes.readUInt16BE(record + 2) === 1) subtable = cmap + bytes.readUInt32BE(record + 4);
  }
  if (subtable < 0 || bytes.readUInt16BE(subtable) !== 4) throw new Error('no format 4 Unicode cmap');
  const segments = bytes.readUInt16BE(subtable + 6) / 2;
  const ends = subtable + 14;
  const starts = ends + segments * 2 + 2;
  const deltas = starts + segments * 2;
  const ranges = deltas + segments * 2;
  const glyphOf = (code: number): number => {
    for (let segment = 0; segment < segments; segment += 1) {
      if (code > bytes.readUInt16BE(ends + segment * 2)) continue;
      const start = bytes.readUInt16BE(starts + segment * 2);
      if (code < start) return 0;
      const delta = bytes.readInt16BE(deltas + segment * 2);
      const rangeOffset = bytes.readUInt16BE(ranges + segment * 2);
      if (rangeOffset === 0) return (code + delta) & 0xffff;
      const glyph = bytes.readUInt16BE(ranges + segment * 2 + rangeOffset + (code - start) * 2);
      return glyph === 0 ? 0 : (glyph + delta) & 0xffff;
    }
    return 0;
  };
  const metrics = bytes.readUInt16BE(hhea + 34);
  const advance = (glyph: number): number => bytes.readUInt16BE(hmtx + Math.min(glyph, metrics - 1) * 4);
  const unitsPerEm = bytes.readUInt16BE(head + 18);
  return [...word].reduce((sum, character) => sum + advance(glyphOf(character.codePointAt(0) ?? 0)), 0) / unitsPerEm;
}
