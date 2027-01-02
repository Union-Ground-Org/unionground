import { useContext, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Button } from "../../components/Button.jsx";
import { useLang } from "../../lib/LanguageContext.jsx";
import { ProfilePhoto, ProfilePhotoContext, usePhoto } from "./ProfilePhoto.jsx";
import { drawCrop, encodePhoto, INITIAL_CROP, openPhoto, PHOTO_EDGE, PHOTO_LIMIT_MB, PHOTO_TYPES } from "./photoCrop.js";
import SpokenMessage from "../../components/SpokenMessage.jsx";

function feedback(code, fallback) {
  switch (code) {
    case "invalid-image": return "settings.photo.invalid";
    case "offline": return "settings.photo.offline";
    case "file-size": return "settings.photo.size";
    case "too-large": return "settings.photo.tooLarge";
    case "scope":
    case "unauthenticated":
    case "writer_session_changed": return "settings.photo.scope";
    default: return fallback;
  }
}

// On a demo account the editor
// is practice only. Add photo stays in view, cannot save and says why; nothing
// is uploaded or stored, and everyone shows initials.
export function PhotoPractice() {
  const { t } = useLang();
  const id = useId();
  return (
    <section className="setin-card photo-editor" aria-labelledby={id}>
      <h2 id={id}>{t("settings.photo.title")}</h2>
      <p>{t("settings.photo.privacy")}</p>
      <div className="photo-editor__actions">
        <Button variant="primary" disabled disabledReason={t("settings.photo.practice")}>{t("settings.photo.add")}</Button>
      </div>
    </section>
  );
}

export function PhotoEditor({ invite = false }) {
  const store = useContext(ProfilePhotoContext);
  if (!store) return null;
  return <Editor key={store.scopeKey} store={store} invite={invite} />;
}

function Editor({ store, invite }) {
  const { t } = useLang();
  const id = useId();
  const target = useMemo(() => ({ userId: store.viewerId }), [store]);
  const status = usePhoto(store, target);
  const input = useRef(null);
  const canvas = useRef(null);
  const write = useRef(null);
  const [image, setImage] = useState(null);
  const [crop, setCrop] = useState(INITIAL_CROP);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [confirm, setConfirm] = useState(false);
  useLayoutEffect(() => () => write.current?.abort(), []);

  // Repaint the retained crop after the access check remounts the canvas.
  useLayoutEffect(() => {
    if (!image || !canvas.current) return;
    try { drawCrop(canvas.current, image, crop); }
    catch {
      setImage(null);
      setError("settings.photo.invalid");
    }
  }, [image, crop, status]);

  async function run(action, file) {
    if (write.current) return;
    const controller = new AbortController();
    write.current = controller;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      if (file) {
        const next = await openPhoto(file);
        if (!controller.signal.aborted) {
          setCrop(INITIAL_CROP);
          setImage(next);
        }
      } else {
        const encoded = action === "save" ? encodePhoto(canvas.current) : undefined;
        await store.change(action, encoded, controller);
        setImage(null);
        setNotice(action === "save" ? "settings.photo.saved" : action === "remove" ? "settings.photo.removed" : "settings.photo.skipped");
      }
    } catch (failure) {
      setError(feedback(failure?.details ?? failure?.message, file ? "settings.photo.invalid" : "settings.photo.writeFailed"));
    } finally {
      write.current = null;
      setConfirm(false);
      setBusy(false);
    }
  }

  if (!status) return null;
  if (invite && !image && (status.photo || status.skipped)) return notice ? <SpokenMessage>{t(notice)}</SpokenMessage> : null;
  // The invitation is optional help: when the read fails it steps aside and
  // Settings keeps the retry, so a steward's desk never shows an error card.
  if (invite && !image && status.error) return null;
  const limits = { size: PHOTO_LIMIT_MB };
  const slider = (axis, key, min, max) => (
    <label>{t(key)}
      <input type="range" min={min} max={max} value={crop[axis]} disabled={busy}
        onChange={(event) => setCrop({ ...crop, [axis]: event.target.valueAsNumber })} />
    </label>
  );
  return (
    <section className="setin-card photo-editor ph-no-capture" data-sentry-mask="true" aria-labelledby={id} aria-busy={busy}
      hidden={invite && !image && status.pending}>
      <h2 id={id}>{t(invite ? "settings.photo.invite" : "settings.photo.title")}</h2>
      <input ref={input} type="file" hidden accept={PHOTO_TYPES.join(",")} aria-label={t("settings.photo.add")}
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void run("choose", file);
        }} />
      <p>{t("settings.photo.privacy")}</p>
      {status.pending ? <p role="status">{t("settings.photo.loading")}</p>
        : status.error ? <>
          <p role="alert">{t(feedback(status.error, "settings.photo.readFailed"))}</p>
          <Button variant="secondary" onClick={() => store.retry(target)}>{t("app.tryAgain")}</Button>
        </> : <>
          {status.photo && <ProfilePhoto self name={store.viewerName || t("settings.photo.self")} />}
          <p id={id + "-limits"}>{t("settings.photo.limits", limits)}</p>
          {image && <div className="photo-editor__crop">
            <canvas ref={canvas} width={PHOTO_EDGE} height={PHOTO_EDGE} role="img" aria-label={t("settings.photo.preview")} />
            <div>
              {slider("zoom", "settings.photo.zoom", 100, 300)}
              {(image.naturalWidth > image.naturalHeight || crop.zoom > 100) && slider("x", "settings.photo.horizontal", 0, 100)}
              {(image.naturalHeight > image.naturalWidth || crop.zoom > 100) && slider("y", "settings.photo.vertical", 0, 100)}
            </div>
          </div>}
          {confirm && <p role="status">{t("settings.photo.confirm")}</p>}
          <div className="photo-editor__actions">
            {confirm ? <>
              <Button variant="destructive" pending={busy} onClick={() => run("remove")}>{t("settings.photo.remove")}</Button>
              <Button variant="secondary" pending={busy} onClick={() => setConfirm(false)}>{t("settings.photo.cancel")}</Button>
            </> : <>
              {image && <Button pending={busy} onClick={() => run("save")}>{t("settings.photo.save")}</Button>}
              <Button variant={image || status.photo ? "secondary" : "primary"} pending={busy} aria-describedby={id + "-limits"}
                onClick={() => input.current?.click()}>{t(image ? "settings.photo.chooseAnother" : status.photo ? "settings.photo.replace" : "settings.photo.add")}</Button>
              {image ? <Button variant="text" pending={busy} onClick={() => { setImage(null); setError(null); }}>{t("settings.photo.cancel")}</Button>
                : status.photo ? <Button variant="destructive" pending={busy} onClick={() => { setConfirm(true); setNotice(null); setError(null); }}>{t("settings.photo.remove")}</Button>
                  : invite && <Button variant="secondary" pending={busy} onClick={() => run("skip")}>{t("settings.photo.skip")}</Button>}
            </>}
          </div>
        </>}
      {busy && <p role="status">{t("settings.photo.working")}</p>}
      {error && <p className="photo-editor__error" role="alert">{t(error, limits)}</p>}
      {notice && <SpokenMessage>{t(notice)}</SpokenMessage>}
    </section>
  );
}
