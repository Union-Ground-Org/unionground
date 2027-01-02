// @vitest-environment node
import { deflateSync } from "node:zlib";
import { PDFDocument, PDFName, PDFString } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { inspectPrivateFileBytes } from "../api/_lib/privateFileSafety.js";
import { inspectPrivateFileInWorker } from "../api/_lib/privateFileInspection.js";

const metadata = (bytes) => ({ filename: "document.pdf", mimeType: "application/pdf", expectedSize: bytes.length });
const inspect = (bytes) => inspectPrivateFileBytes(bytes, metadata(bytes));
const uriAction = { S: "URI", URI: PDFString.of("https://example.invalid/") };
const destination = (doc) => [doc.getPage(0).ref, "Fit"];
async function pdf(change = () => {}, objectStreams = true) {
  const doc = await PDFDocument.create();
  doc.addPage().drawText("Synthetic document");
  await change(doc);
  return Buffer.from(await doc.save({ useObjectStreams: objectStreams }));
}

describe("private PDF structure and active-content inspection", () => {
  it.each([true, false])("parses an ordinary PDF with object streams %s", async (objectStreams) => {
    const bytes = await pdf(undefined, objectStreams);
    await expect(inspect(bytes)).resolves.toMatchObject({ profile: "structure-only", mimeType: "application/pdf" });
    await expect(inspectPrivateFileInWorker(bytes, metadata(bytes))).resolves.toMatchObject({ sizeBytes: bytes.length });
  });

  it.each([true, false])("rejects JavaScript and attachments, including inside compressed objects %s", async (objectStreams) => {
    const script = await pdf((doc) => doc.addJavaScript("synthetic", "void 0"), objectStreams);
    await expect(inspect(script)).rejects.toThrow(/pdf-active/);
    const attachment = await pdf((doc) => doc.attach(Buffer.from("synthetic"), "attachment.txt"), objectStreams);
    await expect(inspect(attachment)).rejects.toThrow(/pdf-active/);
  });

  it.each(["Launch", "GoToR", "SubmitForm", "ImportData", "RichMedia", "XFA"])("rejects %s actions hidden in indirect dictionaries", async (action) => {
    const bytes = await pdf((doc) => {
      const ref = doc.context.register(doc.context.obj({ S: PDFName.of(action), F: PDFString.of("synthetic") }));
      doc.catalog.set(PDFName.of("SyntheticAction"), ref);
    });
    await expect(inspect(bytes)).rejects.toThrow(/pdf-active/);
  });

  it.each([
    ["OpenAction", "direct"], ["OpenAction", "indirect"],
    ["Next", "direct"], ["Next", "indirect"],
  ])("treats an optional %s with %s null as absent", async (key, kind) => {
    const bytes = await pdf((doc) => {
      const nil = doc.context.obj(null);
      const value = kind === "indirect" ? doc.context.register(nil) : nil;
      const action = key === "OpenAction" ? value : doc.context.obj({ S: "GoTo", D: destination(doc), Next: value });
      doc.catalog.set(PDFName.of("OpenAction"), action);
    });
    await expect(inspect(bytes)).resolves.toMatchObject({ sizeBytes: bytes.length });
  });

  it.each([uriAction, { S: "Named", N: "Print" }, {}, { S: null }])("rejects non-GoTo or missing document-open action types %#", async (action) => {
    const bytes = await pdf((doc) => doc.catalog.set(PDFName.of("OpenAction"), doc.context.obj(action)));
    await expect(inspect(bytes)).rejects.toThrow("private-file-pdf-active-content");
  });

  it("rejects a null element inside a Next action array", async () => {
    const bytes = await pdf((doc) => {
      const action = doc.context.obj({ S: "GoTo", D: destination(doc), Next: [null] });
      doc.catalog.set(PDFName.of("OpenAction"), action);
    });
    await expect(inspect(bytes)).rejects.toThrow("private-file-pdf-active-content");
  });

  it("rejects an unresolved OpenAction reference", async () => {
    const bytes = await pdf((doc) => doc.catalog.set(PDFName.of("OpenAction"), doc.context.nextRef()));
    await expect(inspect(bytes)).rejects.toThrow("private-file-pdf-active-content");
  });

  it("checks every branch of an indirect document-open action chain", async () => {
    const bytes = await pdf((doc) => {
      const goTo = { S: "GoTo", D: destination(doc) };
      const first = doc.context.obj(goTo);
      const ref = doc.context.register(first);
      const next = doc.context.obj([{ ...goTo, Next: uriAction }, ref]);
      first.set(PDFName.of("Next"), doc.context.register(next));
      doc.catalog.set(PDFName.of("OpenAction"), ref);
    });
    await expect(inspect(bytes)).rejects.toThrow("private-file-pdf-active-content");
  });

  it("allows a destination array or a chain of internal GoTo actions at open", async () => {
    const array = await pdf((doc) => doc.catalog.set(PDFName.of("OpenAction"), doc.context.obj(destination(doc))));
    const actions = await pdf((doc) => {
      const goTo = { S: "GoTo", D: destination(doc) };
      doc.catalog.set(PDFName.of("OpenAction"), doc.context.obj({ ...goTo, Next: [goTo] }));
    });
    for (const bytes of [array, actions]) await expect(inspect(bytes)).resolves.toMatchObject({ sizeBytes: bytes.length });
  });

  it("allows a URI link annotation activated by the reader", async () => {
    const bytes = await pdf((doc) => {
      const link = doc.context.obj({ Type: "Annot", Subtype: "Link", Rect: [0, 0, 40, 20], A: uriAction });
      doc.getPage(0).node.addAnnot(doc.context.register(link));
    });
    await expect(inspect(bytes)).resolves.toMatchObject({ sizeBytes: bytes.length });
  });

  it("rejects encoded action names rather than scanning raw strings alone", async () => {
    const bytes = await pdf((doc) => doc.addJavaScript("synthetic", "void 0"), false);
    const encoded = Buffer.from(bytes.toString("latin1").replaceAll("/JavaScript", "/J#61vaScript"));
    await expect(inspect(encoded)).rejects.toThrow(/pdf-active/);
  });

  it("rejects malformed, truncated and trailing content", async () => {
    const bytes = await pdf();
    for (const corrupt of [Buffer.from("%PDF-1.7\n%%EOF"), bytes.subarray(0, -20), Buffer.concat([bytes, Buffer.from("MZsynthetic")])]) {
      await expect(inspect(corrupt)).rejects.toThrow(/pdf/);
    }
  });

  it("enforces a cumulative decompression allocation limit, including object-stream parsing", async () => {
    const bytes = await pdf((doc) => {
      const raw = doc.context.stream(deflateSync(Buffer.alloc(32 * 1024 * 1024, 32)), { Filter: "FlateDecode" });
      doc.catalog.set(PDFName.of("SyntheticStream"), doc.context.register(raw));
    });
    await expect(inspectPrivateFileInWorker(bytes, metadata(bytes))).rejects.toThrow(/pdf-(expanded-size|invalid)|inspection-budget/);
  });

  it("rejects excessive page counts", async () => {
    const bytes = await pdf((doc) => { for (let index = 0; index < 300; index += 1) doc.addPage(); });
    await expect(inspect(bytes)).rejects.toThrow(/pdf-page-limit/);
  });
});
