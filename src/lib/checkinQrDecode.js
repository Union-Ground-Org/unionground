// The camera scanner's fallback for browsers without BarcodeDetector (Safari
// on iPad and iPhone, Firefox, desktop Chrome on Linux). The decoder is the
// bundled jsQR package (Apache-2.0), loaded as its own chunk the first time a
// camera starts in such a browser: no remote script and no third-party
// request. It answers in BarcodeDetector's shape, so the scanner's frame loop
// and its 7-character token check stay the same for both paths.

// A phone screen held at a door fills a good part of the frame, so 640 px on
// the long edge keeps the code readable and each decode short on a tablet.
const FALLBACK_SCAN_EDGE = 640;

let decoderLoad = null;

export function loadBundledQrDecoder() {
  decoderLoad ??= import("jsqr").then((module) => module.default ?? module).catch((error) => {
    decoderLoad = null;
    throw error;
  });
  return decoderLoad;
}

// One RGBA frame in, BarcodeDetector-style results out. The check-in code is
// drawn dark on light, so inverted codes are not searched for.
export function decodeQrImage(decode, image) {
  if (!image?.data || !image.width || !image.height) return [];
  const found = decode(image.data, image.width, image.height, { inversionAttempts: "dontInvert" });
  return typeof found?.data === "string" && found.data ? [{ rawValue: found.data, format: "qr_code" }] : [];
}

export function fallbackFrameSize(width, height, edge = FALLBACK_SCAN_EDGE) {
  if (!width || !height) return null;
  const scale = Math.min(1, edge / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

export async function createBundledQrDetector({ loadDecoder = loadBundledQrDecoder, doc = globalThis.document } = {}) {
  const decode = await loadDecoder();
  if (typeof decode !== "function") throw new Error("QR decoder unavailable");
  const canvas = doc.createElement("canvas");
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("Canvas unavailable");
  return {
    async detect(video) {
      const size = fallbackFrameSize(video?.videoWidth, video?.videoHeight);
      if (!size) return [];
      if (canvas.width !== size.width) canvas.width = size.width;
      if (canvas.height !== size.height) canvas.height = size.height;
      context.drawImage(video, 0, 0, size.width, size.height);
      return decodeQrImage(decode, context.getImageData(0, 0, size.width, size.height));
    },
  };
}

// "native" when the browser's own reader handles QR codes, "bundled" when only
// the camera is there, null when the page cannot open a camera at all (no
// secure context or no media devices).
export async function cameraScanMode(nav = globalThis.navigator, Detector = globalThis.BarcodeDetector) {
  if (!nav?.mediaDevices?.getUserMedia) return null;
  if (typeof Detector !== "function") return "bundled";
  try {
    const formats = typeof Detector.getSupportedFormats === "function" ? await Detector.getSupportedFormats() : ["qr_code"];
    return Array.isArray(formats) && formats.includes("qr_code") ? "native" : "bundled";
  } catch {
    // swallow-ok: a reader that cannot list its formats is passed over for the bundled decoder.
    return "bundled";
  }
}
