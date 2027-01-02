// #14588: the camera scanner's bundled QR decoder for browsers without
// BarcodeDetector (Safari on iPad and iPhone). The decoder reads a real
// check-in QR image, and the scanner, with no BarcodeDetector at all, reads
// the same image from the camera and submits the same 7-character token.
import { act, render, screen, fireEvent, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import jsQR from "jsqr";
import { makeCheckinQrMatrix } from "../src/lib/checkinQr.js";
import { cameraScanMode, createBundledQrDetector, decodeQrImage, fallbackFrameSize, loadBundledQrDecoder } from "../src/lib/checkinQrDecode.js";
import { CameraCheckinScanner, SAME_CODE_HOLD_MS } from "../src/components/CameraCheckinScanner.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";

function qrImage(token, scale = 8, quiet = 4) {
  const matrix = makeCheckinQrMatrix(token);
  const width = (matrix.length + quiet * 2) * scale;
  const data = new Uint8ClampedArray(width * width * 4);
  for (let y = 0; y < width; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const dark = matrix[Math.floor(y / scale) - quiet]?.[Math.floor(x / scale) - quiet] === true;
      const offset = (y * width + x) * 4;
      data[offset] = data[offset + 1] = data[offset + 2] = dark ? 0 : 255;
      data[offset + 3] = 255;
    }
  }
  return { data, width, height: width };
}

function fakeCanvasDocument(image) {
  const context = { drawImage: vi.fn(), getImageData: vi.fn(() => image) };
  const canvas = { width: 0, height: 0, getContext: vi.fn(() => context) };
  return { doc: { createElement: vi.fn(() => canvas) }, canvas, context };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: undefined });
});

describe("bundled QR decoder", () => {
  it("reads the 7-character check-in token from a QR image", () => {
    expect(decodeQrImage(jsQR, qrImage("ABC1234"))).toEqual([{ rawValue: "ABC1234", format: "qr_code" }]);
  });

  it("returns nothing for a frame with no code or no pixels", () => {
    const blank = { data: new Uint8ClampedArray(64 * 64 * 4).fill(255), width: 64, height: 64 };
    expect(decodeQrImage(jsQR, blank)).toEqual([]);
    expect(decodeQrImage(jsQR, { data: null, width: 0, height: 0 })).toEqual([]);
  });

  it("loads the decoder from the bundled package", async () => {
    expect(await loadBundledQrDecoder()).toBe(jsQR);
  });

  it("scales a camera frame to at most 640 px on its long edge", () => {
    expect(fallbackFrameSize(1920, 1080)).toEqual({ width: 640, height: 360 });
    expect(fallbackFrameSize(480, 640)).toEqual({ width: 480, height: 640 });
    expect(fallbackFrameSize(0, 640)).toBeNull();
  });

  it("answers in BarcodeDetector's shape from a video frame", async () => {
    const image = qrImage("XYZ7890");
    const { doc, canvas, context } = fakeCanvasDocument(image);
    const detector = await createBundledQrDetector({ doc });
    const video = { videoWidth: image.width, videoHeight: image.height };
    expect(await detector.detect(video)).toEqual([{ rawValue: "XYZ7890", format: "qr_code" }]);
    expect(context.drawImage).toHaveBeenCalledWith(video, 0, 0, image.width, image.height);
    expect(canvas.width).toBe(image.width);
    expect(await detector.detect({ videoWidth: 0, videoHeight: 0 })).toEqual([]);
  });

  it("chooses the browser's reader when it reads QR codes, the bundled one otherwise, and none without a camera", async () => {
    const nav = { mediaDevices: { getUserMedia: () => {} } };
    class WithQr { static getSupportedFormats = async () => ["qr_code"]; }
    class WithoutQr { static getSupportedFormats = async () => ["ean_13"]; }
    expect(await cameraScanMode(nav, WithQr)).toBe("native");
    expect(await cameraScanMode(nav, WithoutQr)).toBe("bundled");
    expect(await cameraScanMode(nav, undefined)).toBe("bundled");
    expect(await cameraScanMode({}, WithQr)).toBeNull();
  });
});

describe("camera scanner without BarcodeDetector (Safari)", () => {
  it("reads a QR image from the camera with the bundled decoder and submits the token once", async () => {
    const image = qrImage("ABC1234");
    const stop = vi.fn();
    const getUserMedia = vi.fn().mockResolvedValue({ getTracks: () => [{ stop }] });
    vi.stubGlobal("BarcodeDetector", undefined);
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia } });
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
    vi.spyOn(HTMLVideoElement.prototype, "videoWidth", "get").mockReturnValue(image.width);
    vi.spyOn(HTMLVideoElement.prototype, "videoHeight", "get").mockReturnValue(image.height);
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ drawImage: vi.fn(), getImageData: vi.fn(() => image) });
    const onCode = vi.fn().mockResolvedValue();

    render(<LanguageProvider><CameraCheckinScanner onCode={onCode} /></LanguageProvider>);
    const startButton = await screen.findByRole("button", { name: "Use the camera" });
    await waitFor(() => expect(startButton).not.toHaveAttribute("aria-disabled", "true"));
    fireEvent.click(startButton);

    await waitFor(() => expect(onCode).toHaveBeenCalledWith("ABC1234"), { timeout: 3_000 });
    expect(onCode).toHaveBeenCalledTimes(1);
    expect(stop).toHaveBeenCalled();
    expect(screen.queryByText("This browser cannot scan with the camera. Type the code instead.")).not.toBeInTheDocument();
  });

  it("drops a frame decoded under Leave and resumes on Stay without reopening the camera", async () => {
    let finish;
    const detect = vi.fn().mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }))
      .mockResolvedValueOnce([{ rawValue: "wrong" }]).mockResolvedValue([{ rawValue: "XYZ7890" }]);
    vi.stubGlobal("BarcodeDetector", class {
      static getSupportedFormats = async () => ["qr_code"];
      detect = detect;
    });
    const getUserMedia = vi.fn().mockResolvedValue({ getTracks: () => [] });
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia } });
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
    const onCode = vi.fn();
    const scanner = (disabled) => <LanguageProvider><CameraCheckinScanner onCode={onCode} autoStart disabled={disabled} /></LanguageProvider>;
    const view = render(scanner(false));
    await waitFor(() => expect(detect).toHaveBeenCalledOnce());
    view.rerender(scanner(true));
    await act(async () => finish([{ rawValue: "ABC1234" }]));
    expect(onCode).not.toHaveBeenCalled();
    view.rerender(scanner(false));
    expect(await screen.findByText(/Open your check-in code/)).toBeInTheDocument();
    await waitFor(() => expect(onCode).toHaveBeenCalledWith("XYZ7890"));
    expect(getUserMedia).toHaveBeenCalledOnce();
  });

  it("keeps one camera stream across station check-ins, pausing only the decoding while the host is busy", async () => {
    const stop = vi.fn();
    const getUserMedia = vi.fn().mockResolvedValue({ getTracks: () => [{ stop }] });
    let shown = "ABC1234";
    class BarcodeDetectorMock {
      static getSupportedFormats = vi.fn().mockResolvedValue(["qr_code"]);
      detect = vi.fn(async () => [{ rawValue: shown }]);
    }
    vi.stubGlobal("BarcodeDetector", BarcodeDetectorMock);
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia } });
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
    const onCode = vi.fn().mockResolvedValue();
    const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
    const station = (pending) => <LanguageProvider><CameraCheckinScanner onCode={onCode} pending={pending} autoStart framed /></LanguageProvider>;

    const view = render(station(false));
    await waitFor(() => expect(onCode).toHaveBeenCalledWith("ABC1234"), { timeout: 3_000 });
    // The host's result card is up: the stream stays open, decoding waits.
    view.rerender(station(true));
    shown = "XYZ7890";
    await wait(150);
    expect(onCode).toHaveBeenCalledTimes(1);
    expect(stop).not.toHaveBeenCalled();
    expect(screen.getByText("Live")).toBeInTheDocument();
    // The card clears: the next member's code is read on the same stream.
    view.rerender(station(false));
    await waitFor(() => expect(onCode).toHaveBeenCalledWith("XYZ7890"), { timeout: 3_000 });
    await wait(150);
    // A code still held up is not sent again, and the camera was asked for once.
    expect(onCode).toHaveBeenCalledTimes(2);
    expect(SAME_CODE_HOLD_MS).toBeGreaterThanOrEqual(3000);
    expect(getUserMedia).toHaveBeenCalledTimes(1);

    // After the person stops it, only their own tap starts it again.
    fireEvent.click(screen.getByRole("button", { name: "Stop the camera" }));
    await waitFor(() => expect(stop).toHaveBeenCalledTimes(1));
    await wait(150);
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    fireEvent.click(await screen.findByRole("button", { name: "Use the camera" }));
    await waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(2));
  });
});
