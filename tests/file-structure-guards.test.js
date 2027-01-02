// @vitest-environment node
//
// The structure check of an uploaded file, field by field. A good picture, a
// good Office file and a good text pass; then exactly one field is made wrong,
// and the file must be refused for that field's reason. Pictures and archives
// are built by hand here, because a library would never write them wrong.
import { crc32, deflateRawSync, deflateSync } from "node:zlib";
import { PDFDocument, PDFName, PDFRef, PDFString } from "pdf-lib";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PRIVATE_FILE_MAX_BYTES, inspectPrivateFileBytes } from "../api/_lib/privateFileSafety.js";
import { inspectPrivateFileInWorker } from "../api/_lib/privateFileInspection.js";

const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const inspect = (bytes, filename = "a.txt", mimeType = "text/plain", expectedSize = bytes.length) => inspectPrivateFileBytes(bytes, { filename, mimeType, expectedSize });
const refused = async (bytes, reason, ...as) => expect(inspect(bytes, ...as)).rejects.toThrow(new RegExp(`^private-file-${reason}$`));
const number = (value, size = 4) => { const out = Buffer.alloc(size); out.writeUIntBE(value, 0, size); return out; };

describe("the door of the structure check", () => {
  const text = Buffer.from("a note");
  it("takes only bytes of the announced size", async () => {
    await expect(inspect(text)).resolves.toMatchObject({ profile: "structure-only", mimeType: "text/plain", sizeBytes: 6 });
    for (const bad of ["a note", null, [1], text.toString("base64")]) await expect(inspectPrivateFileBytes(bad, { filename: "a.txt", mimeType: "text/plain", expectedSize: 6 })).rejects.toThrow("private-file-size-invalid-input");
    for (const size of [5, 7, "6", undefined, 6.5]) await refused(text, "size-mismatch", "a.txt", "text/plain", size ?? null);
    await refused(Buffer.alloc(0), "size-mismatch");
    await refused(Buffer.alloc(PRIVATE_FILE_MAX_BYTES + 1, 97), "size-mismatch");
    await expect(inspectPrivateFileBytes(text)).rejects.toThrow("size-mismatch");
  });

  it("takes no program under any name", async () => {
    for (const start of ["4d5a", "2321", "7f454c46", "feedface", "cefaedfe", "feedfacf", "cffaedfe", "cafebabe", "bebafeca"]) await refused(Buffer.concat([Buffer.from(start, "hex"), text]), "executable");
    await expect(inspect(Buffer.from("M! Z# note"))).resolves.toBeTruthy();
  });

  it("takes only a plain name with the ending of its kind", async () => {
    await expect(inspect(text, "A.B.TXT")).resolves.toBeTruthy();
    for (const name of ["a", "a.pdf", "txt", "a.txt ", "a/b.txt", "a\\b.txt", "a\nb.txt", "a\u007fb.txt", `${"a".repeat(252)}.txt`, 7, null]) await refused(text, "mime-or-extension", name);
    for (const kind of ["text/html", "image/svg+xml", "application/zip", undefined]) await refused(text, "mime-or-extension", "a.txt", kind ?? null);
  });
});

describe("a text file", () => {
  it("is plain text and no other file in disguise", async () => {
    await expect(inspect(Buffer.from("tab\t line\r\n é ñ"))).resolves.toBeTruthy();
    for (const bytes of [Buffer.from([0xff, 0xfe, 0x41]), Buffer.from([0x41, 0xc3])]) await refused(bytes, "text-encoding");
    for (const code of [0, 7, 8, 11, 12, 14, 27, 31, 127]) await refused(Buffer.from(`a${String.fromCharCode(code)}b`), "text-control");
    for (const start of ["%PDF-1.7", "  \n%PDF-1.7", "{\\rtf1 hello}"]) await refused(Buffer.from(start), "mime-mismatch");
    await refused(Buffer.from("504b0304aaaa", "hex"), "mime-mismatch");
    await expect(inspect(Buffer.from("see %PDF- and {\\rtf"))).resolves.toBeTruthy();
  });

  it("calls nothing outside", async () => {
    for (const cell of ["WEBSERVICE(1)", "x importxml (1)", "RTD    (1)", "a|b!c1", "a|topic!$A", 'IMAGE("https://x")', 'image ("//x")', 'IMAGE("www.x")']) for (const [name, kind] of [["a.txt", "text/plain"], ["a.csv", "text/csv"]]) await refused(Buffer.from(cell), "text-active-formula", name, kind);
    for (const note of ["image (attached)", "a | b ! c", "a|b\nc!d", "MYRTD(1)", "- one\n+ two\n=three"]) await expect(inspect(Buffer.from(note)), note).resolves.toBeTruthy();
  });

  it("holds no formula in a table, in whatever cell it hides", async () => {
    const table = (value) => inspect(Buffer.from(value), "a.csv", "text/csv");
    for (const value of ["=1", "a,=1", "a;=1", "a\t=1", "a\n=1", "a\r=1", '"=1"', 'a,"=1,2"', "+a", "-a", "@a", '""=1', 'a,"=1', `-${"1".repeat(65)}`, "-1-1", "+1e99999", "-1,a,\t=1"]) await expect(table(value), value).rejects.toThrow("private-file-text-active-formula");
    for (const value of ["-5", "+1.5", '"-1,200.00"', "+2e9", "-.5", "-5.", "a,-5,b", "a=1", "a,b-c", '"a,=1"', "", " "].filter(Boolean)) await expect(table(value), value).resolves.toBeTruthy();
  });
});

describe("a PNG picture", () => {
  const SIGNATURE = Buffer.from("89504e470d0a1a0a", "hex");
  const chunk = (type, data = Buffer.alloc(0), sum) => { const body = Buffer.concat([Buffer.from(type, "latin1"), data]); return Buffer.concat([number(data.length), body, number(sum ?? crc32(body))]); };
  // 3 by 2 pixels; the row size follows from colour and depth.
  const header = ({ width = 3, height = 2, depth = 8, color = 2, tail = [0, 0, 0] } = {}) => Buffer.concat([number(width), number(height), Buffer.from([depth, color, ...tail])]);
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
  const pixels = ({ width = 3, height = 2, depth = 8, color = 2 } = {}, filter = 0) => { const row = Math.ceil(width * channels[color] * depth / 8) + 1; const out = Buffer.alloc(row * height); for (let y = 0; y < height; y += 1) out[y * row] = filter; return out; };
  const png = ({ head = {}, before = [], data, after = [], end = chunk("IEND"), rest = Buffer.alloc(0), first } = {}) => Buffer.concat([SIGNATURE, first ?? chunk("IHDR", header(head)), ...before, ...(data ?? [chunk("IDAT", deflateSync(pixels(head)))]), ...after, end, rest]);
  const look = (bytes) => inspect(bytes, "a.png", "image/png");
  const no = async (parts, reason) => refused(Buffer.isBuffer(parts) ? parts : png(parts), `image-${reason}`, "a.png", "image/png");
  const palette = (entries) => chunk("PLTE", Buffer.alloc(entries * 3));

  it("passes in every colour and depth it knows", async () => {
    for (const [color, depths] of [[0, [1, 2, 4, 8, 16]], [2, [8, 16]], [4, [8, 16]], [6, [8, 16]]]) for (const depth of depths) await expect(look(png({ head: { color, depth } }))).resolves.toBeTruthy();
    for (const depth of [1, 2, 4, 8]) await expect(look(png({ head: { color: 3, depth }, before: [palette(2)] }))).resolves.toBeTruthy();
    for (const filter of [1, 2, 3, 4]) await expect(look(png({ data: [chunk("IDAT", deflateSync(pixels({}, filter)))] }))).resolves.toBeTruthy();
    const packed = deflateSync(pixels());
    await expect(look(png({ data: [chunk("IDAT", packed.subarray(0, 4)), chunk("IDAT", packed.subarray(4))] }))).resolves.toBeTruthy();
    const small = [chunk("sRGB", Buffer.from([3])), chunk("gAMA", number(45455)), chunk("cHRM", Buffer.alloc(32)), chunk("pHYs", Buffer.concat([Buffer.alloc(8), Buffer.from([1])])), chunk("tRNS", Buffer.alloc(6))];
    await expect(look(png({ before: small }))).resolves.toBeTruthy();
    await expect(look(png({ head: { color: 0 }, before: [chunk("tRNS", Buffer.alloc(2))] }))).resolves.toBeTruthy();
    await expect(look(png({ head: { color: 3 }, before: [palette(2), chunk("tRNS", Buffer.alloc(2))] }))).resolves.toBeTruthy();
  });

  it("starts as one", async () => {
    await refused(Buffer.from("not a picture"), "mime-mismatch", "a.png", "image/png");
    await no({ first: chunk("sRGB", Buffer.from([0])) }, "header");
    for (const size of [12, 14]) await no({ first: chunk("IHDR", Buffer.concat([header(), Buffer.alloc(2)]).subarray(0, size)) }, "header");
    await no({ before: [chunk("IHDR", header())] }, "duplicate-chunk");
  });

  it.each([
    ["no width", { width: 0 }], ["no height", { height: 0 }], ["too wide", { width: 16385 }], ["too high", { height: 16385 }], ["an unknown colour", { color: 1 }], ["a depth its colour does not have", { color: 2, depth: 4 }], ["a palette of depth 16", { color: 3, depth: 16 }], ["depth 3", { color: 0, depth: 3 }],
    ["another packing", { tail: [1, 0, 0] }], ["another filter family", { tail: [0, 1, 0] }], ["rows in turns", { tail: [0, 0, 1] }],
  ])("is not one with %s", async (_, head) => no(png({ first: chunk("IHDR", header(head)), data: [chunk("IDAT", deflateSync(Buffer.alloc(4)))] }), "profile"));

  it("does not grow beyond the limit", async () => {
    await no(png({ first: chunk("IHDR", header({ width: 16384, height: 16384 })) }), "expanded-size");
    await no(png({ first: chunk("IHDR", header({ width: 5000, height: 1748 })) }), "expanded-size"); // 26,221,748 bytes, just over 25 MiB
  });

  it("carries nothing beside the picture", async () => {
    for (const type of ["tEXt", "eXIf", "iTXt", "zTXt", "tIME", "acTL", "iCCP"]) await no({ before: [chunk(type, Buffer.from("a"))] }, "metadata-or-unsupported-chunk");
    await no({ rest: Buffer.from("MZ") }, "trailing-or-missing-data");
    await no({ end: chunk("IEND", Buffer.from("x")) }, "trailing-or-missing-data");
    await no({ data: [] }, "trailing-or-missing-data");
    await no({ data: [chunk("IDAT", Buffer.concat([deflateSync(pixels()), Buffer.from("hidden")]))] }, "compressed-trailing");
    await no({ end: Buffer.alloc(0) }, "missing-end");
  });

  it("is whole and in order", async () => {
    await no({ end: chunk("IEND").subarray(0, 11) }, "truncated");
    await no({ end: Buffer.concat([number(1), chunk("IEND").subarray(4)]) }, "truncated");
    await no({ before: [chunk("sRGB", Buffer.from([0]), 1)] }, "checksum");
    await no({ before: [chunk("sRGB", Buffer.from([0])), chunk("sRGB", Buffer.from([0]))] }, "duplicate-chunk");
    const data = chunk("IDAT", deflateSync(pixels()));
    await no({ data: [data, chunk("sRGB", Buffer.from([0])), data] }, "chunk-order");
    await no({ head: { color: 6 }, after: [chunk("PLTE", Buffer.alloc(3))] }, "palette");
  });

  it("unpacks to exactly its rows", async () => {
    await no({ data: [chunk("IDAT", Buffer.from("garbage"))] }, "compression");
    await no({ data: [chunk("IDAT", deflateSync(pixels().subarray(1)))] }, "data-size");
    await no({ data: [chunk("IDAT", deflateSync(Buffer.concat([pixels(), Buffer.alloc(1)])))] }, "compression");
    for (const row of [0, 1]) { const bytes = pixels(); bytes[row * 10] = 5; await no({ data: [chunk("IDAT", deflateSync(bytes))] }, "filter"); }
  });

  it("has a palette only where and as large as it may be", async () => {
    await no({ head: { color: 3 } }, "data-order");
    for (const [head, size] of [[{ color: 3 }, 0], [{ color: 3 }, 4], [{ color: 2 }, 771], [{ color: 0 }, 3], [{ color: 4 }, 3]]) await no({ head, before: [chunk("PLTE", Buffer.alloc(size))] }, "palette");
    await no({ head: { color: 3, depth: 1 }, before: [palette(3)] }, "palette");
    await expect(look(png({ head: { color: 2 }, before: [palette(200)] }))).resolves.toBeTruthy();
  });

  it("has small notes only in their own size and range", async () => {
    for (const [type, data] of [["sRGB", [4]], ["sRGB", [0, 0]], ["sRGB", []], ["gAMA", [0, 0, 0, 0]], ["gAMA", [1]], ["cHRM", Array(31).fill(0)], ["pHYs", Array(8).fill(0)], ["pHYs", [...Array(8).fill(0), 2]]]) await no({ before: [chunk(type, Buffer.from(data))] }, "chunk");
    await no({ after: [chunk("gAMA", number(1))] }, "chunk-order");
    for (const [head, size, before = []] of [[{ color: 2 }, 2], [{ color: 0 }, 6], [{ color: 6 }, 2], [{ color: 4 }, 6], [{ color: 3 }, 1], [{ color: 3 }, 0, [palette(2)]], [{ color: 3 }, 3, [palette(2)]]]) await no({ head, before: [...before, chunk("tRNS", Buffer.alloc(size))] }, "transparency");
  });
});

describe("an Office file", () => {
  const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
  const S = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
  const R = "http://schemas.openxmlformats.org/package/2006/relationships";
  const TYPES = ["[Content_Types].xml", '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>'];
  const RELS = ["_rels/.rels", `<Relationships xmlns="${R}"/>`];
  const document = (body = "") => ["word/document.xml", `<w:document xmlns:w="${W}"><w:body>${body}</w:body></w:document>`];
  const book = (body = "") => ["xl/workbook.xml", `<workbook xmlns="${S}">${body}</workbook>`];
  const word = (...more) => [TYPES, RELS, document(), ...more];
  const sheet = (...more) => [TYPES, RELS, book(), ...more];

  // One archive, written by hand. Each member: [name, text or bytes, { central, local } fields to write wrong].
  function zip(members, { end = {}, gap = Buffer.alloc(0), afterDirectory = Buffer.alloc(0) } = {}) {
    const locals = [];
    const central = [];
    let offset = 0;
    for (const [name, content, wrong = {}] of members) {
      const plain = Buffer.from(content);
      const method = wrong.method ?? 8;
      const packed = wrong.packed ?? (method === 8 ? deflateRawSync(plain) : plain);
      const base = { flags: 0, method, crc: crc32(plain), packed: packed.length, size: plain.length, name: Buffer.from(name) };
      const here = { ...base, ...wrong.both, ...wrong.local };
      const there = { ...base, comment: Buffer.alloc(0), disk: 0, attributes: 0, offset, ...wrong.both, ...wrong.central };
      const top = Buffer.alloc(30);
      top.writeUInt32LE(wrong.localMark ?? 0x04034b50); top.writeUInt16LE(20, 4); top.writeUInt16LE(here.flags, 6); top.writeUInt16LE(here.method, 8); top.writeUInt32LE(here.crc, 14); top.writeUInt32LE(here.packed, 18); top.writeUInt32LE(here.size, 22); top.writeUInt16LE(here.nameSize ?? here.name.length, 26);
      locals.push(top, here.name, packed);
      offset += 30 + here.name.length + packed.length;
      const entry = Buffer.alloc(46);
      entry.writeUInt32LE(wrong.centralMark ?? 0x02014b50); entry.writeUInt16LE(20, 4); entry.writeUInt16LE(20, 6); entry.writeUInt16LE(there.flags, 8); entry.writeUInt16LE(there.method, 10); entry.writeUInt32LE(there.crc, 16); entry.writeUInt32LE(there.packed, 20); entry.writeUInt32LE(there.size, 24);
      entry.writeUInt16LE(there.nameSize ?? there.name.length, 28); entry.writeUInt16LE(there.comment.length, 32); entry.writeUInt16LE(there.disk, 34); entry.writeUInt32LE(there.attributes, 38); entry.writeUInt32LE(there.offset, 42);
      central.push(entry, there.name, there.comment);
    }
    const directory = Buffer.concat(central);
    const last = { mark: 0x06054b50, disk: 0, start: 0, here: members.length, all: members.length, size: directory.length, at: offset + gap.length, comment: 0, ...end };
    const tail = Buffer.alloc(22);
    tail.writeUInt32LE(last.mark); tail.writeUInt16LE(last.disk, 4); tail.writeUInt16LE(last.start, 6); tail.writeUInt16LE(last.here, 8); tail.writeUInt16LE(last.all, 10); tail.writeUInt32LE(last.size, 12); tail.writeUInt32LE(last.at, 16); tail.writeUInt16LE(last.comment, 20);
    return Buffer.concat([...locals, gap, directory, afterDirectory, tail]);
  }
  const look = (members, options, kind = DOCX) => inspect(zip(members, options), kind === DOCX ? "a.docx" : "a.xlsx", kind);
  const no = async (members, reason, options, kind) => expect(look(members, options, kind)).rejects.toThrow(new RegExp(`^private-file-${reason}$`));
  const extra = (name, content = "", wrong = {}) => word([name, content, wrong]);

  it("passes when it is a plain one, packed or not", async () => {
    await expect(look(word())).resolves.toMatchObject({ mimeType: DOCX });
    await expect(look(word().map(([name, content]) => [name, content, { method: 0 }]))).resolves.toBeTruthy();
    await expect(look(sheet(["xl/", "", { method: 0 }]), {}, XLSX)).resolves.toMatchObject({ mimeType: XLSX });
    await expect(look(word(["word/a.xml", "<a/>", { both: { flags: 0x0800 } }]))).resolves.toBeTruthy();
  });

  it("is the kind it says", async () => {
    await no(word(), "archive-mime-mismatch", {}, XLSX);
    await no(sheet(), "archive-mime-mismatch");
    await no([...word(), book()], "archive-mime-mismatch");
    for (const missing of [0, 1, 2]) await no(word().filter((_, index) => index !== missing), "archive-mime-mismatch");
  });

  it("ends in one clean directory", async () => {
    await refused(Buffer.from("504b0506", "hex"), "archive-end", "a.docx", DOCX);
    for (const end of [{ mark: 1 }, { comment: 1 }, { disk: 1 }, { start: 1 }]) await no(word(), "archive-end", { end });
    for (const end of [{ all: 0 }, { all: 0, here: 0 }, { all: 4 }, { here: 2 }, { size: 1 }, { at: 1 }]) await no(word(), "archive-directory", { end });
    await no(word(["a.xml", "<a/>", { centralMark: 1 }]), "archive-directory");
    await no(word(), "archive-hidden-data", { gap: Buffer.from("hidden") });
    const hidden = Buffer.from("hidden");
    const size = zip(word()).readUInt32LE(zip(word()).length - 10);
    await no(word(), "archive-hidden-data", { afterDirectory: hidden, end: { size: size + hidden.length } });
  });

  it("has at most 2,000 workers", async () => {
    const many = (count) => Array.from({ length: count }, (_, index) => [`word/${index}/`, "", { method: 0 }]);
    await expect(look(word(...many(1997)))).resolves.toBeTruthy();
    await no(word(...many(1998)), "archive-directory");
  });

  it("has members without comments, secrets, links or gaps", async () => {
    for (const central of [{ comment: Buffer.from("x") }, { flags: 1 }, { flags: 8 }, { method: 12 }, { disk: 1 }, { offset: 1 }, { attributes: 0xa1ff0000 }, { nameSize: 0 }, { nameSize: 60000 }]) await no(extra("a.xml", "<a/>", { central }), "archive-member");
    for (const local of [{ flags: 0x0800 }, { method: 0 }, { crc: 1 }, { packed: 1 }, { size: 1 }, { name: Buffer.from("b.xml") }]) await no(extra("a.xml", "<a/>", { local }), "archive-local-mismatch");
    await no(extra("a.xml", "<a/>", { localMark: 1 }), "archive-size");
  });

  it.each(["../a.xml", "a/../b.xml", "./a.xml", "a//b.xml", "a /b.xml", "/a.xml", "a\\b.xml", "a\u0000.xml", "é.xml", "WORD/document.xml", "word/vbaProject.xml", "word/activeX/a.xml", "word/embeddings/a.xml", "a.exe", "a.dll", "a.com", "a.scr", "a.bat", "a.cmd", "a.ps1", "a.sh", "a.js", "a.vbs", "a.bin", "a.jar", "a.ZIP"])("has no member named %j", async (name) => no(extra(name, "<a/>"), "archive-executable-or-path"));

  it("unpacks to exactly what it says, within the limit", async () => {
    await no(extra("a.xml", "<a/>", { both: { size: 26 * 1024 * 1024 } }), "archive-size");
    await no([...word(), ...Array.from({ length: 3 }, (_, n) => [`a${n}.xml`, `<a>${" ".repeat(9 * 1024 * 1024)}</a>`])], "archive-size");
    await no(extra("a.xml", "<a/>", { packed: Buffer.from("garbage!") }), "archive-compression");
    await no(extra("a.xml", "<a/>", { packed: Buffer.concat([deflateRawSync(Buffer.from("<a/>")), Buffer.from("x")]) }), "archive-compressed-trailing");
    await no(extra("a.xml", "<a/>", { both: { crc: 1 } }), "archive-checksum-or-size");
    await no(extra("a.xml", "<a/>", { both: { size: 5 } }), "archive-checksum-or-size");
    await no(extra("a.xml", "<a/>", { both: { size: 3 } }), "archive-compression");
  });

  it("holds no program and nothing it cannot check", async () => {
    await no(extra("a.xml", "MZ<a/>"), "archive-executable");
    for (const name of ["a.pdf", "a.txt", "a.html", "a.svg", "a"]) await no(extra(name, "text"), "archive-unsupported-member");
    await no(extra("folder/", "data"), "archive-directory-data");
    await no(extra("a.png", "text"), "mime-mismatch");
    await no(extra("a.PNG", "text"), "mime-mismatch");
  });

  it("is made of plain XML with the right roots", async () => {
    await no(extra("a.xml", '<!DOCTYPE a [<!ENTITY b SYSTEM "file:///etc/passwd">]><a/>'), "archive-xml-doctype");
    for (const content of ["<a>", "text", "<a></b>", ""]) await no(extra("a.xml", content), "archive-xml");
    for (const [index, name, content] of [[2, "word/document.xml", `<w:body xmlns:w="${W}"/>`], [2, "word/document.xml", "<document/>"], [0, "[Content_Types].xml", "<Types/>"], [0, "[Content_Types].xml", '<Type xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>'], [1, "_rels/.rels", "<Relationships/>"], [1, "_rels/.rels", `<Relationship xmlns="${R}"/>`]]) await no(word().map((member, at) => (at === index ? [name, content] : member)), "archive-document-root");
    for (const content of ["<workbook/>", `<sheet xmlns="${S}"/>`]) await no([TYPES, RELS, ["xl/workbook.xml", content]], "archive-document-root", {}, XLSX);
    await no(extra("word/_rels/document.xml.rels", "<a/>"), "archive-document-root");
  });

  it("reaches for nothing outside when it is opened", async () => {
    const link = (type, mode = "External", more = "") => ["word/_rels/document.xml.rels", `<Relationships xmlns="${R}"><Relationship Id="1" Type="${type}" Target="https://x" ${mode ? `TargetMode="${mode}"` : ""} ${more}/></Relationships>`];
    const hyperlink = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink";
    await expect(look(word(link(hyperlink)))).resolves.toBeTruthy();
    await expect(look(word(link("http://x/image", null)))).resolves.toBeTruthy();
    for (const mode of ["External", "external"]) await no(word(link("http://x/attachedTemplate", mode)), "archive-active-relationship");
    await no(word(link(hyperlink, "External", 'xmlns:q="http://q" q:TargetMode="External"')), "archive-active-relationship");
    for (const value of ["application/vnd.ms-word.document.macroEnabled.main+xml", "word/vbaProject.b"]) await no(extra("a.xml", `<a b="${value}"/>`), "archive-executable");
    for (const field of ["DDE a", "DDEAUTO a", "INCLUDETEXT a", "INCLUDEPICTURE a", "IMPORT a", "LINK a", "DATABASE a"]) {
      await no([TYPES, RELS, document(`<w:fldSimple w:instr=" ${field} "/>`)], "archive-active-field");
      await no([TYPES, RELS, document(`<w:instrText> ${field} </w:instrText>`)], "archive-active-field");
      await no([TYPES, RELS, document(`<w:instrText>${field.slice(0, 2)}</w:instrText><w:t>text</w:t><w:instrText><![CDATA[${field.slice(2)}]]></w:instrText>`)], "archive-active-field");
    }
    await expect(look([TYPES, RELS, document('<w:fldSimple w:instr=" PAGE "/><w:instrText> DATE </w:instrText><w:t>LINK to DATABASE</w:t>')])).resolves.toBeTruthy();
  });

  it("calculates nothing from outside", async () => {
    const cell = (xml) => look(sheet(["xl/a.xml", `<a xmlns="${S}" xmlns:x="http://schemas.microsoft.com/office/excel/2006/main">${xml}</a>`]), {}, XLSX);
    const calls = ['WEBSERVICE("x")', "IMAGE(A1)", "cmd|'/c calc'!A1", "_xlfn.RTD (1)", "IMPORTDATA    (1)"];
    for (const name of ["f", "definedName", "calculatedColumnFormula", "totalsRowFormula", "formula", "formula1", "formula2", "x:f"]) for (const call of calls) await expect(cell(`<${name}>${call}</${name}>`), `${name} ${call}`).rejects.toThrow("private-file-archive-active-formula");
    await expect(cell("<f>WEB<b/>SERVICE(1)</f>")).rejects.toThrow("archive-active-formula");
    await expect(cell(`<calculatedItem formula="IMAGE(1)"/>`)).rejects.toThrow("archive-active-formula");
    for (const name of ["ddeLink", "oleLink"]) await expect(cell(`<${name}/>`)).rejects.toThrow("archive-active-formula");
    await expect(cell("<connection/>")).rejects.toThrow("archive-active-connection");
    for (const xml of ["<f>SUM(A1:A2)</f><f>B1</f>", '<f>HYPERLINK("RTD(","a|b!c")</f>', "<f>'IMAGE('!A1</f>", '<f>"a ""WEBSERVICE("""</f>', "<v>WEBSERVICE(1)</v>", '<b formula="SUM(1)"/>']) await expect(cell(xml), xml).resolves.toBeTruthy();
    await expect(cell('<f>"open WEBSERVICE(1)</f>')).rejects.toThrow("archive-active-formula");
  });
});

describe("a PDF", () => {
  const PDF = "application/pdf";
  const make = async (change = () => {}, { pages = 1, objectStreams = true } = {}) => {
    const doc = await PDFDocument.create();
    for (let page = 0; page < pages; page += 1) doc.addPage();
    await change(doc);
    return Buffer.from(await doc.save({ useObjectStreams: objectStreams }));
  };
  const look = (bytes) => inspect(bytes, "a.pdf", PDF);
  const no = (bytes, reason) => refused(bytes, reason, "a.pdf", PDF);
  // Everything in a PDF that acts by itself, plays, opens a program or carries another file.
  const ACTIVE = ["JavaScript", "JS", "Launch", "GoToR", "GoToE", "SubmitForm", "ImportData", "RichMedia", "RichMediaContent", "Movie", "Sound", "Rendition", "Screen", "XFA", "EmbeddedFile", "EmbeddedFiles", "Filespec", "EF", "AA"];

  it("passes when it only shows its pages and links", async () => {
    const link = (doc) => doc.getPage(0).node.set(PDFName.of("Annots"), doc.context.obj([{ Type: "Annot", Subtype: "Link", A: { S: "URI", URI: PDFString.of("https://example.org/") } }]));
    for (const objectStreams of [true, false]) await expect(look(await make(link, { objectStreams }))).resolves.toMatchObject({ mimeType: PDF });
  });

  it.each(ACTIVE)("does nothing by itself: %s", async (name) => {
    // As the name of an entry, as the kind of an action, deep in a list, and written with an escape.
    await no(await make((doc) => doc.getPage(0).node.set(PDFName.of(name), doc.context.obj({}))), "pdf-active-content");
    await no(await make((doc) => { doc.context.register(doc.context.obj([[{ S: name }]])); }), "pdf-active-content");
    await no(await make((doc) => { doc.context.register(doc.context.stream("text", { [name]: 1 })); }), "pdf-active-content"); // on a stream
    const plain = await make((doc) => { doc.context.register(doc.context.obj({ S: name })); }, { objectStreams: false });
    const escaped = Buffer.from(plain.toString("latin1").replace(new RegExp(`/S /${name}\\b`), `/S /#${name.charCodeAt(0).toString(16)}${name.slice(1)}`), "latin1");
    // Two signs longer in the last object: the table at the end still finds its place, or the file is refused as broken, never passed.
    expect(escaped.length).toBe(plain.length + 2);
    await expect(look(escaped)).rejects.toThrow(/^private-file-pdf-/);
  });

  it("opens on a page of its own, and on nothing else", async () => {
    const open = (value) => make((doc) => doc.catalog.set(PDFName.of("OpenAction"), doc.context.obj(value(doc))));
    await expect(look(await open((doc) => [doc.getPage(0).ref, "Fit"]))).resolves.toBeTruthy();
    await expect(look(await open((doc) => ({ S: "GoTo", D: [doc.getPage(0).ref, "Fit"] })))).resolves.toBeTruthy();
    for (const action of [{ S: "URI", URI: PDFString.of("https://example.org/") }, { S: "Named", N: "Print" }, {}, 7]) await no(await open(() => action), "pdf-active-content");
    await no(await open((doc) => ({ S: "GoTo", D: [doc.getPage(0).ref, "Fit"], Next: [{ S: "GoTo" }, { S: "URI" }] })), "pdf-active-content");
  });

  it("is whole, open to be read and of a bounded number of parts", async () => {
    await no(await make((doc) => { doc.context.trailerInfo.Encrypt = doc.context.register(doc.context.obj({ Filter: "Standard", V: 1 })); }, { objectStreams: false }), "pdf-(encrypted|invalid)");
    await no(await make((doc) => { doc.context.register(doc.context.obj([PDFRef.of(9999)])); }), "pdf-invalid-reference");
    const many = (count) => make((doc) => { doc.context.register(doc.context.obj(Array(count).fill(1))); });
    await expect(look(await many(1000))).resolves.toBeTruthy();
    await no(await many(100_001), "pdf-object-limit");
  });

  it("has a page, and at most 300", async () => {
    await expect(look(await make(undefined, { pages: 300 }))).resolves.toBeTruthy();
    await no(await make(undefined, { pages: 301 }), "pdf-page-limit");
  });

  it("begins and ends as one whole file", async () => {
    const good = await make();
    const text = good.toString("latin1");
    await expect(look(Buffer.concat([good, Buffer.from("\n\n")]))).resolves.toBeTruthy();
    for (const start of ["%PDF-1.8", "%PDF-3.0", " %PDF-1.7", "%PDF-1.7x"]) await no(Buffer.from(text.replace(/^%PDF-1\.\d/, start), "latin1"), "mime-mismatch");
    await no(Buffer.concat([good, Buffer.from("<script>")]), "pdf-trailing-or-truncated");
    await no(good.subarray(0, good.length - 8), "pdf-trailing-or-truncated");
    for (const place of ["7", String(good.length * 10)]) await no(Buffer.from(text.replace(/startxref\s+\d+/, `startxref\n${place}`), "latin1"), "pdf-trailing-or-truncated");
  });
});

describe("the checker's own time and room", () => {
  afterEach(() => vi.useRealTimers());
  const meta = { filename: "a.txt", mimeType: "text/plain", expectedSize: 6 };
  const text = Buffer.from("a note");

  it("answers as the check itself does", async () => {
    await expect(inspectPrivateFileInWorker(text, meta)).resolves.toMatchObject({ sizeBytes: 6 });
    await expect(inspectPrivateFileInWorker(Buffer.from("MZnote"), meta)).rejects.toThrow(/^private-file-executable$/);
    expect(text.toString()).toBe("a note");
  });

  it("starts nothing without bytes, time or a living request", async () => {
    for (const bytes of ["text", null, new Uint8Array(0), new Uint8Array(PRIVATE_FILE_MAX_BYTES + 1)]) await expect(inspectPrivateFileInWorker(bytes, meta)).rejects.toThrow("private-file-size");
    for (const timeoutMs of [0, -1, 1.5, 5001, "1000"]) await expect(inspectPrivateFileInWorker(text, meta, { timeoutMs })).rejects.toThrow("private-file-inspection-budget");
    await expect(inspectPrivateFileInWorker(text, meta, { signal: AbortSignal.abort() })).rejects.toThrow("private-file-inspection-budget");
  });

  it("stops when the request ends or the time is up", async () => {
    const request = new AbortController();
    const running = inspectPrivateFileInWorker(text, meta, { signal: request.signal });
    request.abort();
    await expect(running).rejects.toThrow("private-file-inspection-budget");
    await expect(inspectPrivateFileInWorker(text, meta, { timeoutMs: 1 })).rejects.toThrow("private-file-inspection-budget");
  });
});
