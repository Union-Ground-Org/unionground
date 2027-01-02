import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import { useLang } from "../lib/LanguageContext.jsx";
import { CHECKIN_TOKEN_ALPHABET } from "../lib/checkinQr.js";
import { cameraScanMode, createBundledQrDetector } from "../lib/checkinQrDecode.js";
import { BusyButton } from "./BusyControls.jsx";
import SpokenMessage from "./SpokenMessage.jsx";

const TOKEN_PATTERN = new RegExp(`^[${CHECKIN_TOKEN_ALPHABET}]{7}$`);
const REFUSED_ERRORS = new Set(["NotAllowedError", "SecurityError"]);
const NO_CAMERA_ERRORS = new Set(["NotFoundError", "NotReadableError", "OverconstrainedError"]);
// A restarted camera (the station) would read a code that is still held up
// again at once. The same code is sent again only after it has been out of
// view this long, so a refused code is not resent in a loop.
export const SAME_CODE_HOLD_MS = 4000;

function startFailureKey(error) {
  const name = error?.name;
  if (REFUSED_ERRORS.has(name)) return "steward.scanCameraDenied";
  if (NO_CAMERA_ERRORS.has(name)) return "steward.scanCameraNoCamera";
  return "steward.scanCameraFailed";
}

// pending: the host's check-in write is running. Start camera
// stays focusable and refuses activation until it settles, as it does while
// the camera itself is starting. disabled: the host refuses it outright.
// A browser without BarcodeDetector (Safari on iPad and iPhone) reads
// the code with the bundled decoder instead (src/lib/checkinQrDecode.js).
// The check-in station passes autoStart: the camera starts once with the
// station and its stream stays open from one member to the next. After each
// code, and while the host is busy or disabled, only the decoding pauses, so
// the browser is asked for the camera once per station start (Safari and
// Firefox refuse getUserMedia without a recent tap). framed draws the camera
// window with still corner marks and the live dot while it scans; `overlay` is drawn over that window.
export const CameraCheckinScanner = forwardRef(function CameraCheckinScanner({ disabled = false, pending = false, onCode, autoStart = false, framed = false, overlay = null }, ref) {
  const { t } = useLang();
  const [supported, setSupported] = useState(null);
  const modeRef = useRef(null);
  const lastCodeRef = useRef({ token: "", at: 0 });
  // Station decoding pauses while a code is being written, while the host is
  // busy (its result card is up) or disabled (the Leave question is open).
  const awaitingRef = useRef(false);
  const pausedRef = useRef(false);
  const autoStartedRef = useRef(false);
  const onCodeRef = useRef(onCode);
  // Counts handled codes, so the pause is read again after each write even
  // when the host's own state did not change.
  const [handledCount, setHandledCount] = useState(0);
  const [scanning, setScanning] = useState(false);
  const [starting, setStarting] = useState(false);
  const [errorKey, setErrorKey] = useState("");
  const [wrongCode, setWrongCode] = useState(false);
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const frameRef = useRef(null);
  const detectorRef = useRef(null);
  const handledRef = useRef(false);
  const mountedRef = useRef(true);
  const generationRef = useRef(0);

  const stop = useCallback(() => {
    generationRef.current += 1;
    if (frameRef.current != null) {
      window.cancelAnimationFrame(frameRef.current);
      frameRef.current = null;
    }
    for (const track of streamRef.current?.getTracks?.() || []) track.stop();
    streamRef.current = null;
    detectorRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    if (mountedRef.current) {
      setScanning(false);
      setStarting(false);
      setWrongCode(false);
    }
  }, []);


  useEffect(() => {
    mountedRef.current = true;
    let cancelled = false;
    async function detectSupport() {
      const mode = await cameraScanMode();
      modeRef.current = mode;
      if (!cancelled) setSupported(mode !== null);
    }
    void detectSupport();
    return () => {
      cancelled = true;
      mountedRef.current = false;
      generationRef.current += 1;
      if (frameRef.current != null) window.cancelAnimationFrame(frameRef.current);
      for (const track of streamRef.current?.getTracks?.() || []) track.stop();
      streamRef.current = null;
      detectorRef.current = null;
    };
  }, []);

  useEffect(() => {
    onCodeRef.current = onCode;
  }, [onCode]);

  useLayoutEffect(() => {
    pausedRef.current = pending || disabled || awaitingRef.current;
  }, [disabled, handledCount, pending]);

  const scanFrame = useCallback(async (generation) => {
    if (generation !== generationRef.current || !mountedRef.current
      || !streamRef.current || handledRef.current || !detectorRef.current || !videoRef.current) return;
    const stream = streamRef.current;
    if (autoStart && pausedRef.current) {
      frameRef.current = window.requestAnimationFrame(() => void scanFrame(generation));
      return;
    }
    const detector = detectorRef.current;
    const video = videoRef.current;
    try {
      const codes = await detector.detect(video);
      if (generation !== generationRef.current || !mountedRef.current || streamRef.current !== stream) return;
      // Leave can open while the detector is resolving this frame.
      if (autoStart && pausedRef.current) {
        frameRef.current = window.requestAnimationFrame(() => void scanFrame(generation));
        return;
      }
      const token = String(codes?.[0]?.rawValue || "").trim().toUpperCase();
      const now = Date.now();
      const repeat = token && token === lastCodeRef.current.token && now - lastCodeRef.current.at < SAME_CODE_HOLD_MS;
      if (repeat) {
        lastCodeRef.current = { token, at: now };
      } else if (TOKEN_PATTERN.test(token) && autoStart) {
        // Station: keep the stream, pause decoding until the host settles.
        lastCodeRef.current = { token, at: now };
        awaitingRef.current = true;
        pausedRef.current = true;
        try {
          await onCodeRef.current(token);
        } finally {
          awaitingRef.current = false;
          if (mountedRef.current) setHandledCount((count) => count + 1);
        }
      } else if (TOKEN_PATTERN.test(token)) {
        lastCodeRef.current = { token, at: now };
        handledRef.current = true;
        stop();
        await onCodeRef.current(token);
        return;
      } else if (token) {
        setWrongCode(true);
      }
    } catch {
      // A single undecodable frame is normal while the phone is moving. Keep
      // the stream local and try the next frame; permission failures are
      // handled during camera startup below.
    }
    if (generation === generationRef.current && mountedRef.current
      && streamRef.current === stream && !handledRef.current) {
      frameRef.current = window.requestAnimationFrame(() => void scanFrame(generation));
    }
  }, [autoStart, stop]);

  // A press of "Use the camera" (byPerson: the click event) forgets the last
  // code, so a person can deliberately send the same code again.
  const start = useCallback(async (byPerson = false) => {
    if (!supported || starting || scanning || disabled || pending) return;
    if (byPerson) lastCodeRef.current = { token: "", at: 0 };
    const generation = generationRef.current + 1;
    generationRef.current = generation;
    setStarting(true);
    setErrorKey("");
    handledRef.current = false;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: "environment" } },
      });
      if (!mountedRef.current || generation !== generationRef.current) {
        for (const track of stream.getTracks?.() || []) track.stop();
        return;
      }
      streamRef.current = stream;
      const detector = modeRef.current === "native"
        ? new globalThis.BarcodeDetector({ formats: ["qr_code"] })
        : await createBundledQrDetector();
      if (!mountedRef.current || generation !== generationRef.current || streamRef.current !== stream) {
        if (streamRef.current === stream) stop();
        return;
      }
      detectorRef.current = detector;
      const video = videoRef.current;
      if (!video) {
        stop();
        return;
      }
      video.srcObject = stream;
      await video.play();
      if (!mountedRef.current || generation !== generationRef.current || streamRef.current !== stream) {
        if (streamRef.current === stream) stop();
        return;
      }
      setStarting(false);
      setScanning(true);
      void scanFrame(generation);
    } catch (error) {
      if (!mountedRef.current || generation !== generationRef.current) return;
      stop();
      if (mountedRef.current) setErrorKey(startFailureKey(error));
    }
  }, [disabled, pending, scanFrame, scanning, starting, stop, supported]);

  useImperativeHandle(ref, () => ({ stop, start }), [start, stop]);

  // Station: start the camera once, as the station opens (its Start station
  // tap). Never again from an effect: after a stop or a failed start, the
  // person's own "Use the camera" tap starts it.
  useEffect(() => {
    if (!autoStart || autoStartedRef.current || supported !== true || scanning || starting || disabled || pending) return;
    autoStartedRef.current = true;
    void start();
  }, [autoStart, disabled, pending, scanning, start, starting, supported]);

  // Without a camera the station's result card still needs its window.
  if (supported === false && framed && overlay) {
    return <div className="cwk-camera cwk-camera--framed"><div className="cwk-camera__window">{overlay}</div></div>;
  }
  if (supported === false) {
    return <SpokenMessage className="cwk-form__help">{t("steward.scanCameraUnsupported")}</SpokenMessage>;
  }

  const video = (
    <video
      ref={videoRef}
      className={scanning ? "cwk-camera__preview" : "cwk-camera__preview cwk-camera__preview--hidden"}
      autoPlay
      muted
      playsInline
      role="img"
      aria-label={t("steward.scanCameraPreview")}
    />
  );
  return (
    <div className={framed ? "cwk-camera cwk-camera--framed" : "cwk-camera"}>
      {framed ? (
        <div className="cwk-camera__window" data-scanning={scanning ? "" : undefined}>
          {video}
          <span className="cwk-camera__corner cwk-camera__corner--tl" aria-hidden="true" />
          <span className="cwk-camera__corner cwk-camera__corner--tr" aria-hidden="true" />
          <span className="cwk-camera__corner cwk-camera__corner--bl" aria-hidden="true" />
          <span className="cwk-camera__corner cwk-camera__corner--br" aria-hidden="true" />
          {scanning && <span className="cwk-camera__live" aria-hidden="true"><span className="home-live-dot" />{t("eventCheckin.cameraLive")}</span>}
          {overlay}
        </div>
      ) : video}
      {scanning && (wrongCode || !autoStart) && <SpokenMessage className="cwk-form__help">
        {t(autoStart ? "eventCheckin.stationWrongCode" : wrongCode ? "steward.scanCameraWrongCode" : "steward.scanCameraHint")}
      </SpokenMessage>}
      {errorKey && <SpokenMessage className="cwk-form__help">{t(errorKey)}</SpokenMessage>}
      {supported === null ? (
        <p className="cwk-form__help" role="status" aria-busy="true">{t("steward.scanCameraChecking")}</p>
      ) : scanning ? (
        <button type="button" className="cwk-btn cwk-btn--soft cwk-btn--wide" onClick={stop}>
          {t("steward.scanCameraStop")}
        </button>
      ) : (
        <BusyButton type="button" className="cwk-btn cwk-btn--soft cwk-btn--wide" pending={pending || starting} disabled={disabled} disabledReason={t("steward.cameraLeaveFirst")} onClick={start}>
          {t(starting ? "steward.scanCameraStarting" : "steward.scanCamera")}
        </BusyButton>
      )}
    </div>
  );
});
