// @vitest-environment node
//
// A photo a member uploads may hold more than the picture: where it was taken,
// a second file behind its end, a size that fills the server's memory. So every
// byte of a JPEG or WebP has to belong to the picture. Each case takes a sound
// picture apart, changes one thing and puts it together again.
import sharp from "sharp";
import { beforeAll, describe, expect, it } from "vitest";
import { inspectPrivateRaster } from "../api/_lib/privateFileRaster.js";

const [WIDTH, HEIGHT] = [48, 40];
const ROOM = WIDTH * HEIGHT * 4;
const picture = (channels) => sharp(Buffer.from(Array.from({ length: WIDTH * HEIGHT * channels }, (_, at) => (at * 7919 + (at >> 3) * 104729) % 251)), { raw: { width: WIDTH, height: HEIGHT, channels } });
const why = async (bytes, format, budget = { remaining: ROOM }) => { try { await inspectPrivateRaster(bytes, format, budget); return "good"; } catch (error) { return error.message.replace("private-file-image-", ""); } };
const MARKED = Buffer.from("/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDABQODxIPDRQSEBIXFRQYHjIhHhwcHj0sLiQySUBMS0dARkVQWnNiUFVtVkVGZIhlbXd7gYKBTmCNl4x9lnN+gXz/2wBDARUXFx4aHjshITt8U0ZTfHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHz/wAARCAAQABgDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/90ABAAB/9oADAMBAAIRAxEAPwDLooorlJP/0MuiiiuUk//Z", "base64");
const u16 = (value) => Buffer.from([value >> 8, value & 255]);

describe("a JPEG", () => {
  // [marker, what stands in it, the picture data behind it].
  let parts;
  const JFIF = Buffer.from([0x4a, 0x46, 0x49, 0x46, 0, 1, 2, 0, 0, 72, 0, 72, 0, 0]);
  const join = (list) => Buffer.concat([Buffer.from([0xff, 0xd8]), ...list.flatMap(([marker, data, picture = Buffer.alloc(0), length = data?.length + 2]) => [Buffer.from([0xff, marker]), ...(data ? [u16(length), data] : []), picture])]);
  const at = (marker) => parts.findIndex(([one]) => one === marker);
  // The same picture with one part changed, or with parts put in before it.
  const changed = (marker, change) => join(parts.map((part, index) => (index === at(marker) ? change([...part]) : part)));
  const before = (marker, ...more) => join([...parts.slice(0, at(marker)), ...more, ...parts.slice(at(marker))]);
  const byte = (place, value) => ([marker, data, ...rest]) => { const copy = Buffer.from(data); copy[place] = value; return [marker, copy, ...rest]; };

  beforeAll(async () => {
    const bytes = await picture(3).jpeg({ quality: 90 }).toBuffer();
    parts = [];
    for (let offset = 2; offset < bytes.length;) {
      const marker = bytes[offset + 1];
      if (marker === 0xd9) { parts.push([marker]); break; }
      const end = offset + 2 + bytes.readUInt16BE(offset + 2);
      let next = end;
      if (marker === 0xda) while (bytes[next] !== 0xff || bytes[next + 1] === 0) next += 1;
      parts.push([marker, bytes.subarray(offset + 4, end), bytes.subarray(end, next)]);
      offset = next;
    }
    expect(join(parts)).toEqual(bytes);
  });

  it("passes when it is a picture and nothing else", async () => {
    expect(await why(join(parts), "jpeg")).toBe("good");
    const grey = await picture(3).toColourspace("b-w").jpeg().toBuffer();
    expect((await sharp(grey).metadata()).channels).toBe(1);
    expect(await why(grey, "jpeg")).toBe("good");
    // One with restart marks between its blocks, which sharp does not write: 24 by 16 pixels of one colour.
    expect(MARKED.includes(Buffer.from([0xff, 0xd0]))).toBe(true);
    expect(await why(MARKED, "jpeg", { remaining: 24 * 16 * 4 })).toBe("good");
    // Filling signs before a part are allowed, and so is the maker's note that says how the colours are stored.
    expect(await why(join(parts.map((part, index) => (index === 1 ? [0xff, null, Buffer.concat([Buffer.from([part[0]]), u16(part[1].length + 2), part[1]])] : part))), "jpeg")).toBe("good");
    expect(await why(before(0xdb, [0xe0, JFIF]), "jpeg")).toBe("good");
    expect(await why(before(0xdb, [0xee, Buffer.concat([Buffer.from("Adobe"), Buffer.from([0, 100, 0, 0, 0, 0, 1])])]), "jpeg")).toBe("good");
  });

  it.each([
    ["is too short", () => Buffer.from([0xff, 0xd8, 0xff]), "private-file-mime-mismatch"],
    ["begins otherwise", () => Buffer.from("no picture at all"), "private-file-mime-mismatch"],
    ["carries a place or a camera", () => before(0xdb, [0xe1, Buffer.from("Exif\0\0GPS")]), "metadata-or-profile"],
    ["carries a colour profile", () => before(0xdb, [0xe2, Buffer.from("ICC_PROFILE\0")]), "metadata-or-profile"],
    ["carries a comment", () => before(0xda, [0xfe, Buffer.from("a note")]), "metadata-or-profile"],
    ["is of a rare kind", () => changed(0xc0, ([, ...rest]) => [0xc1, ...rest]), "metadata-or-profile"],
    ["has a small picture in its first part", () => before(0xdb, byte(12, 1)([0xe0, JFIF])), "metadata"],
    ["has a small picture, told by its height", () => before(0xdb, byte(13, 1)([0xe0, JFIF])), "metadata"],
    ["has a first part with more in it", () => before(0xdb, [0xe0, Buffer.concat([JFIF, Buffer.from("x")])]), "metadata"],
    ["has a first part of another name", () => before(0xdb, byte(3, 0x58)([0xe0, JFIF])), "metadata"],
    ["has a longer maker's note", () => before(0xdb, [0xee, Buffer.from("Adobe and more")]), "metadata"],
    ["has another maker's note", () => before(0xdb, [0xee, Buffer.from("Somebody els")]), "metadata"],
    ["has loose bytes between its parts", () => changed(0xdb, ([marker, data]) => [marker, data, Buffer.from([0])]), "marker"],
    ["stops within a part's length", () => join(parts.slice(0, 2)).subarray(0, -parts[1][1].length - 1), "truncated"],
    ["has a part of no length", () => changed(0xdb, ([marker, data]) => [marker, data, undefined, 1]), "truncated"],
    ["has a part that runs past the end", () => changed(0xda, ([marker, data, rest]) => [marker, data, rest, 65535]), "truncated"],
    ["has no picture", () => join([[0xd9]]), "trailing-or-missing-data"],
    ["has a size and no picture", () => join(parts.filter(([marker]) => marker !== 0xda)), "trailing-or-missing-data"],
    ["has something behind its end", () => Buffer.concat([join(parts), Buffer.from([0xff])]), "trailing-or-missing-data"],
    ["has no end", () => join(parts.slice(0, -1)), "missing-end"],
    ["tells its size twice", () => before(0xda, parts[at(0xc0)]), "profile"],
    ["has twelve bits to a colour", () => changed(0xc0, byte(0, 12)), "profile"],
    ["has four colours", () => changed(0xc0, ([marker, data]) => { const four = Buffer.concat([data, Buffer.from([4, 17, 0])]); four[5] = 4; return [marker, four]; }), "profile"],
    ["has more in its size part than its colours", () => changed(0xc0, ([marker, data]) => [marker, Buffer.concat([data, Buffer.from("x")])]), "profile"],
    ["has a size part that is cut", () => changed(0xc0, ([marker, data]) => [marker, data.subarray(0, 5)]), "profile"],
    ["is no pixel wide", () => changed(0xc0, ([marker, data]) => [marker, Buffer.concat([data.subarray(0, 3), u16(0), data.subarray(5)])]), "profile"],
    ["is no pixel high", () => changed(0xc0, ([marker, data]) => [marker, Buffer.concat([data.subarray(0, 1), u16(0), data.subarray(3)])]), "profile"],
    ["is far too wide", () => changed(0xc0, ([marker, data]) => [marker, Buffer.concat([data.subarray(0, 3), u16(16385), data.subarray(5)])]), "profile"],
    ["is far too high", () => changed(0xc0, ([marker, data]) => [marker, Buffer.concat([data.subarray(0, 1), u16(16385), data.subarray(3)])]), "profile"],
    ["shows a picture before its size", () => join([parts[at(0xda)], ...parts]), "profile"],
    ["has more before its picture data than its colours", () => changed(0xda, ([marker, data, rest]) => [marker, Buffer.concat([data, Buffer.from("x")]), rest]), "profile"],
    ["has nothing before its picture data", () => changed(0xda, ([marker, , rest]) => [marker, Buffer.alloc(0), rest]), "profile"],
    ["has only half of its picture data", () => changed(0xda, ([marker, data, rest]) => [marker, data, rest.subarray(0, rest.length >> 1)]), "decode"],
  ])("is refused when it %s", async (_case, make, reason) => {
    expect(await why(make(), "jpeg", { remaining: 2 ** 32 })).toBe(reason);
  });
});

describe("a WebP", () => {
  let [lossy, clear, whole, wholeClear] = [];
  const chunk = (type, data, { length = data.length, pad = 0 } = {}) => { const head = Buffer.alloc(8); head.write(type, "ascii"); head.writeUInt32LE(length, 4); return Buffer.concat([head, data, ...(length % 2 ? [Buffer.from([pad])] : [])]); };
  const riff = (...chunks) => { const body = Buffer.concat(chunks); const head = Buffer.from("RIFF    WEBP"); head.writeUInt32LE(body.length + 4, 4); return Buffer.concat([head, body]); };
  const canvas = (flags, { width = WIDTH, height = HEIGHT, more = 0 } = {}) => { const data = Buffer.alloc(10 + more); data[0] = flags; data.writeUIntLE(width - 1, 4, 3); data.writeUIntLE(height - 1, 7, 3); return data; };
  const inside = (bytes) => { const out = {}; for (let offset = 12; offset < bytes.length;) { const length = bytes.readUInt32LE(offset + 4); out[bytes.toString("ascii", offset, offset + 4)] = bytes.subarray(offset + 8, offset + 8 + length); offset += 8 + length + (length % 2); } return out; };
  const byte = (data, place, value) => { const copy = Buffer.from(data); copy[place] = value; return copy; };

  beforeAll(async () => {
    lossy = inside(await picture(3).webp({ quality: 80 }).toBuffer())["VP8 "];
    clear = inside(await picture(4).webp({ quality: 80 }).toBuffer());
    whole = inside(await picture(3).webp({ lossless: true }).toBuffer()).VP8L;
    wholeClear = inside(await picture(4).webp({ lossless: true }).toBuffer()).VP8L;
    expect([lossy, clear["VP8 "], clear.ALPH, whole, wholeClear].every((one) => one?.length)).toBe(true);
  });

  it("passes when it is a picture and nothing else", async () => {
    for (const good of [
      riff(chunk("VP8 ", lossy)), riff(chunk("VP8X", canvas(0)), chunk("VP8 ", lossy)), riff(chunk("VP8X", canvas(0x10)), chunk("ALPH", clear.ALPH), chunk("VP8 ", clear["VP8 "])),
      riff(chunk("VP8L", whole)), riff(chunk("VP8X", canvas(0x10)), chunk("VP8L", wholeClear)),
    ]) expect(await why(good, "webp")).toBe("good");
  });

  it.each([
    ["is too short", () => Buffer.from("RIFF"), "private-file-mime-mismatch"],
    ["begins otherwise", () => byte(riff(chunk("VP8 ", lossy)), 3, 0x58), "private-file-mime-mismatch"],
    ["is another file of that family", () => byte(riff(chunk("VP8 ", lossy)), 8, 0x58), "private-file-mime-mismatch"],
    ["has something behind its end", () => Buffer.concat([riff(chunk("VP8 ", lossy)), Buffer.from("MZ")]), "trailing-or-truncated"],
    ["stops before its end", () => riff(chunk("VP8 ", lossy)).subarray(0, -2), "trailing-or-truncated"],
    ["has a loose end", () => riff(chunk("VP8X", canvas(0)), Buffer.from("VP8 ")), "truncated"],
    ["has a part that runs past the end", () => riff(chunk("VP8 ", lossy, { length: lossy.length + 2 })), "truncated"],
    ["hides a sign in the filling", () => riff(chunk("VP8X", canvas(0x10)), chunk("ALPH", Buffer.from([0, 1, 2]), { pad: 1 }), chunk("VP8 ", lossy)), "padding"],
    ...["EXIF", "XMP ", "ICCP", "ANIM", "ANMF", "TEXT"].map((type) => [`carries ${type.trim()}`, () => riff(chunk(type, Buffer.from("GPS!")), chunk("VP8 ", lossy)), "metadata-or-animation"]),
    ...[0x01, 0x02, 0x04, 0x08, 0x20, 0x40, 0x80].map((flag) => [`announces more than a picture (${flag})`, () => riff(chunk("VP8X", canvas(flag)), chunk("VP8 ", lossy)), "metadata-or-animation"]),
    ...[1, 2, 3].map((place) => [`holds a sign in an empty place (${place})`, () => riff(chunk("VP8X", byte(canvas(0), place, 1)), chunk("VP8 ", lossy)), "metadata-or-animation"]),
    ["has a longer first part", () => riff(chunk("VP8X", canvas(0, { more: 2 })), chunk("VP8 ", lossy)), "metadata-or-animation"],
    ["tells its canvas twice", () => riff(chunk("VP8X", canvas(0)), chunk("VP8X", canvas(0)), chunk("VP8 ", lossy)), "chunk-order"],
    ["holds two pictures", () => riff(chunk("VP8 ", lossy), chunk("VP8L", whole)), "chunk-order"],
    ["tells its canvas after the picture", () => riff(chunk("VP8 ", lossy), chunk("VP8X", canvas(0))), "chunk-order"],
    ["has a transparent part nobody announced", () => riff(chunk("ALPH", clear.ALPH), chunk("VP8 ", clear["VP8 "])), "profile"],
    ["has a transparent part although it said none", () => riff(chunk("VP8X", canvas(0)), chunk("ALPH", clear.ALPH), chunk("VP8 ", clear["VP8 "])), "profile"],
    ["has an empty transparent part", () => riff(chunk("VP8X", canvas(0x10)), chunk("ALPH", Buffer.alloc(0)), chunk("VP8 ", clear["VP8 "])), "profile"],
    ["announces a transparent part that is not there", () => riff(chunk("VP8X", canvas(0x10)), chunk("VP8 ", lossy)), "profile"],
    ["is cut within its size", () => riff(chunk("VP8 ", lossy.subarray(0, 8))), "profile"],
    ["is one picture of a film", () => riff(chunk("VP8 ", byte(lossy, 0, lossy[0] | 1))), "profile"],
    ["has no start sign", () => riff(chunk("VP8 ", byte(lossy, 3, 0))), "profile"],
    ["is no pixel wide", () => riff(chunk("VP8 ", byte(byte(lossy, 6, 0), 7, 0))), "profile"],
    ["is no pixel high", () => riff(chunk("VP8 ", byte(byte(lossy, 8, 0), 9, 0))), "profile"],
    ["is a whole one cut within its size", () => riff(chunk("VP8L", whole.subarray(0, 4))), "profile"],
    ["is a whole one without its sign", () => riff(chunk("VP8L", byte(whole, 0, 0x2e))), "profile"],
    ["is a whole one of a later version", () => riff(chunk("VP8L", byte(whole, 4, whole[4] | 0x20))), "profile"],
    ["is a whole one with a second transparent part", () => riff(chunk("VP8X", canvas(0x10)), chunk("ALPH", clear.ALPH), chunk("VP8L", wholeClear)), "profile"],
    ["is a whole one that is transparent although it said not", () => riff(chunk("VP8X", canvas(0)), chunk("VP8L", wholeClear)), "profile"],
    ["is a whole one that is not transparent although it said so", () => riff(chunk("VP8X", canvas(0x10)), chunk("VP8L", whole)), "profile"],
    ["has a wider canvas than its picture", () => riff(chunk("VP8X", canvas(0, { width: WIDTH + 1 })), chunk("VP8 ", lossy)), "profile"],
    ["has a higher canvas than its picture", () => riff(chunk("VP8X", canvas(0, { height: HEIGHT + 1 })), chunk("VP8 ", lossy)), "profile"],
    ["has a canvas and no picture", () => riff(chunk("VP8X", canvas(0))), "profile"],
    ["is empty", () => riff(), "profile"],
    ["has only half of its picture data", () => riff(chunk("VP8 ", lossy.subarray(0, (lossy.length >> 2) * 2))), "decode"],
  ])("is refused when it %s", async (_case, make, reason) => {
    expect(await why(make(), "webp", { remaining: 2 ** 32 })).toBe(reason);
  });
});

describe("the room a picture takes when it is opened", () => {
  it("is counted for every picture of one file together, before any is opened", async () => {
    const [jpeg, webp] = [await picture(3).jpeg().toBuffer(), await picture(3).webp().toBuffer()];
    const budget = { remaining: 2 * ROOM };
    expect([await why(jpeg, "jpeg", budget), budget.remaining, await why(webp, "webp", budget), budget.remaining]).toEqual(["good", ROOM, "good", 0]);
    for (const [bytes, format] of [[jpeg, "jpeg"], [webp, "webp"]]) {
      expect(await why(bytes, format, { remaining: ROOM - 1 })).toBe("expanded-size");
      expect(await why(bytes, format, budget)).toBe("expanded-size");
    }
  });
});
