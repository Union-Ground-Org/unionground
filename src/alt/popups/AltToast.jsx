// The alternate shell's toast (popups behave as
// in the prototype's Work page). The prototype's UG.toast (core.js) drops a
// forest pill into one `.toasts` stack at the foot of the content column; it
// rises in with ug-tin (.35s), stays 4.2 s, then fades out over .3s and is
// removed at 320 ms. App keeps the notice state and its Undo action; this
// component only draws it the prototype's way. Accessibility behavior from
// the app's own ActionToast: a toast with an action holds while the pointer
// or keyboard focus is on it, and a timed-out action toast that held focus
// hands it to the main landmark instead of dropping it on the body. Failures
// announce immediately and stay until dismissed; `stay` keeps a result that
// needs reading, announced politely.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useLang } from "../../lib/LanguageContext.jsx";
import { rpcErrorTextAtRender } from "../../lib/rpcErrorText.js";
import SpokenMessage from "../../components/SpokenMessage.jsx";

const TOAST_MS = 4200;
const TOAST_FADE_MS = 320;

const MODAL_SURFACE = ':is(.app-dialog, .ug-modal)[role="dialog"][aria-modal="true"]';

export function AltToast({ notice = "", noticeId = notice, action = null, failure = false, stay = false, inline = false, onDismiss, onAction }) {
  const { t } = useLang();
  const toastRef = useRef(null);
  const returnFocusRef = useRef(null);
  const failureAnchor = useRef(null);
  const [failureHost] = useState(() => typeof document === "undefined" ? null : document.createElement("div"));
  const placeFailure = Boolean(notice && failure && !inline && failureHost);
  const onDismissRef = useRef(onDismiss);
  onDismissRef.current = onDismiss;
  const [held, setHeld] = useState({ hover: false, focus: false });
  // The notice that has started to fade; a newer notice is never "leaving".
  const [leavingId, setLeavingId] = useState(null);
  const lasting = failure || stay;
  const leaving = !lasting && Boolean(notice) && leavingId === noticeId;
  const hasAction = Boolean(action);
  const paused = lasting || (hasAction && (held.hover || held.focus));
  // A changed text node alone is not a new live-region message; alternate an
  // invisible mark so a repeated confirmation is announced again.
  const mark = typeof noticeId === "number" ? (noticeId % 2 ? "\u200B" : "\u200C") : "";

  useLayoutEffect(() => {
    if (!placeFailure) return undefined;
    const anchor = failureAnchor.current;
    const shell = anchor.closest(".ugalt");
    const place = () => {
      const dialogs = shell ? [...shell.querySelectorAll(MODAL_SURFACE)] : [];
      const dialog = dialogs.reverse().find((surface) => !surface.closest('[hidden], [inert], [aria-hidden="true"]'));
      const target = dialog ?? anchor;
      if (failureHost.parentElement !== target) target.append(failureHost);
    };
    failureHost.className = "ug-alt-toast-host";
    place();
    const observer = shell ? new MutationObserver(place) : null;
    observer?.observe(shell, { childList: true, subtree: true, attributes: true, attributeFilter: ["inert", "aria-hidden", "hidden"] });
    return () => {
      observer?.disconnect();
      failureHost.remove();
    };
  }, [failureHost, placeFailure]);

  useEffect(() => { setHeld({ hover: false, focus: false }); }, [notice, noticeId]);

  useEffect(() => {
    if (!notice || paused || leaving) return undefined;
    const timer = window.setTimeout(() => setLeavingId(noticeId), TOAST_MS);
    return () => window.clearTimeout(timer);
  }, [notice, noticeId, paused, leaving]);

  useEffect(() => {
    if (!leaving) return undefined;
    const timer = window.setTimeout(() => {
      const hadFocus = Boolean(toastRef.current?.contains(document.activeElement));
      onDismissRef.current?.();
      if (hadFocus) document.getElementById("main-content")?.focus();
    }, TOAST_FADE_MS);
    return () => window.clearTimeout(timer);
  }, [leaving, noticeId]);

  const leaves = (event) => !(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget));

  const content = (
    <SpokenMessage as="div" className="ug-toasts" urgent={failure}>
      {notice ? (
        <div
          ref={toastRef}
          key={noticeId}
          className="ug-toast"
          data-restored-draft={action?.restoredDraft || undefined}
          style={leaving ? { transition: "opacity .3s", opacity: 0 } : undefined}
          onMouseEnter={() => setHeld((current) => ({ ...current, hover: true }))}
          onMouseLeave={(event) => { if (leaves(event)) setHeld((current) => ({ ...current, hover: false })); }}
          onFocusCapture={(event) => {
            if (leaves(event)) returnFocusRef.current = event.relatedTarget;
            setHeld((current) => ({ ...current, focus: true }));
          }}
          onBlurCapture={(event) => { if (leaves(event)) setHeld((current) => ({ ...current, focus: false })); }}
        >
          <span className="ug-tx">{rpcErrorTextAtRender(t, notice)}</span>
          {mark ? <span className="ug-sr">{mark}</span> : null}
          {action ? <button type="button" onClick={onAction}>{action.label}</button> : null}
          {lasting ? <button type="button" onClick={(event) => {
            if (document.activeElement === event.currentTarget) {
              const previous = returnFocusRef.current;
              const modal = event.currentTarget.closest(MODAL_SURFACE);
              if (previous?.isConnected && !previous.closest("[inert]") && (!modal || modal.contains(previous))) {
                previous.focus?.({ preventScroll: true });
              }
              if (document.activeElement === event.currentTarget) {
                const fallback = modal
                  ? modal.querySelector(":scope > header > button, :scope > .ug-modal-x")
                  : document.getElementById("main-content");
                fallback?.focus({ preventScroll: true });
              }
            }
            onDismiss?.();
          }}>{t("toast.dismissMessage")}</button> : null}
        </div>
      ) : null}
    </SpokenMessage>
  );
  return placeFailure ? <><div className="ug-alt-toast-anchor" ref={failureAnchor} />{createPortal(content, failureHost)}</> : content;
}
