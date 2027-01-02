import { useCallback, useEffect, useRef, useState } from "react";
import { useLang } from "../lib/LanguageContext.jsx";
import { mayReloadByItself, SETTINGS_RETRY_PAUSES_MS, settingsAnswer, settingsNeverArrived } from "../lib/settingsRetry.js";
import { AppLoadingScreen } from "../MemberShellShared.jsx";
import { BusyButton } from "./BusyControls.jsx";
import { BrandMark } from "./BrandMark.jsx";

// One function for the life of the page: the round of tries below starts again
// whenever this changes.
const reloadPage = () => globalThis.location.reload();

// Shown when the app has no server settings. It asks for them again by
// itself behind the ordinary loading screen, loads the page once more when
// they come, and otherwise says so in plain words with Try again. Settings that
// did arrive and name no server are not the person's connection: it says so at
// once, without asking.
export function SettingsRetryScreen({ readSettings = settingsAnswer, reload = reloadPage, lost = settingsNeverArrived(), mayReload = mayReloadByItself, pauses = SETTINGS_RETRY_PAUSES_MS, onDemo = null }) {
  const { t } = useLang();
  const [phase, setPhase] = useState(lost ? "loading" : "failed");
  const [presses, setPresses] = useState(0);
  const live = useRef(true);

  const ask = useCallback(async (maySkip) => {
    for (const pause of pauses) {
      if (pause) await new Promise((done) => setTimeout(done, pause));
      if (maySkip()) return "stopped";
      if (await readSettings()) return maySkip() ? "stopped" : "arrived";
    }
    return maySkip() ? "stopped" : "failed";
  }, [pauses, readSettings]);

  useEffect(() => {
    let stopped = false;
    live.current = true;
    if (import.meta.env.DEV) console.error("No server settings: set VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY for this environment.");
    if (!lost) return () => { live.current = false; };
    ask(() => stopped).then((outcome) => {
      if (outcome === "stopped") return;
      if (outcome === "arrived" && mayReload()) reload();
      else setPhase("failed");
    });
    return () => { stopped = true; live.current = false; };
  }, [ask, lost, mayReload, reload]);

  async function tryAgain() {
    setPhase("trying");
    const outcome = await ask(() => !live.current);
    if (outcome === "stopped") return;
    if (outcome === "arrived") { reload(); return; }
    setPresses((count) => count + 1);
    setPhase("failed");
  }

  if (phase === "loading") return <AppLoadingScreen label={t("app.loading")} />;
  const trying = phase === "trying";
  return (
    <div className="sg-app">
      <main className="app-column data-error data-error--boot">
        <span className="loading-screen__brand" aria-hidden="true"><BrandMark size={48} /></span>
        <h1>{t("app.startFailedTitle")}</h1>
        <p role="alert">{t(lost ? "app.startFailedBody" : "app.startUnavailableBody")}</p>
        <div className="error-actions">
          <BusyButton className="dialog-primary" type="button" pending={trying} onClick={tryAgain}>{t(trying ? "app.tryingAgain" : "app.tryAgain")}</BusyButton>
          {/* A deployment without a server still has the fixture tour. */}
          {onDemo && <button className="auth-demo" type="button" onClick={onDemo}>{t("auth.demo")}</button>}
        </div>
        <p role="status">{presses > 0 && !trying ? t("app.startStillFailed", { count: presses }) : ""}</p>
      </main>
    </div>
  );
}
