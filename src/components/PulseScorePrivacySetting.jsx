import { useEffect, useId, useRef, useState } from "react";
import { BusyButton, BusyInput } from "./BusyControls.jsx";
import { useLang } from "../lib/LanguageContext.jsx";

const COPY = {
  en: {
    title: "Pulse privacy", label: "Share my score with my committee members",
    note: "On by default. Turning it off hides your score, its parts and last activity from the staff who can see your name. Your name remains on their authorized worker list. Covering committee members can see named workers; campaign leads, Advisors, Admins and the campaign chair can see named workers only in campaigns of 25 or fewer active workers.",
    urgent: "An issue past its deadline can still show as Urgent, because it comes from the issue, not your score.",
    loading: "Loading your saved preference…", saving: "Saving…", saved: "Choice saved.",
    loadError: "Your preference could not be loaded. Your saved choice has not changed.",
    saveError: "We could not confirm your choice was saved. Retry to check your saved choice.",
    retry: "Retry score preference", practice: "Practice choice only. Your saved preference has not changed.",
  },
  es: {
    title: "Privacidad de Pulso", label: "Compartir mi puntuación con el comité",
    note: "Activado de forma predeterminada. Desactivarlo oculta tu puntuación, sus partes y tu última actividad al personal que puede ver tu nombre. Tu nombre permanece en la lista de trabajadores que tiene permiso para ver. Quienes cubren a un trabajador como miembros del comité pueden verlo por nombre; quienes son líderes de campaña, Asesores/as o Administradores/as, o tienen la presidencia de campaña, solo en campañas de 25 trabajadores activos o menos.",
    urgent: "Un asunto que ha pasado su plazo puede seguir apareciendo como Urgente, porque proviene del asunto, no de tu puntuación.",
    loading: "Cargando tu preferencia guardada…", saving: "Guardando…", saved: "Elección guardada.",
    loadError: "No se pudo cargar tu preferencia. Tu elección guardada no ha cambiado.",
    saveError: "No pudimos confirmar si se guardó tu elección. Reintenta para comprobar tu elección guardada.",
    retry: "Reintentar preferencia de puntuación", practice: "Solo es una elección de práctica. Tu preferencia guardada no ha cambiado.",
  },
};

export function PulseScorePrivacySetting({ api }) {
  const { lang } = useLang();
  const copy = COPY[lang] || COPY.en;
  const id = useId();
  const epoch = useRef(0);
  const lock = useRef(false);
  const [attempt, setAttempt] = useState(0);
  const [value, setValue] = useState(null);
  const [state, setState] = useState("loading");
  useEffect(() => {
    const current = ++epoch.current;
    lock.current = false;
    setValue(null); setState("loading");
    Promise.resolve().then(() => api.load()).then(loaded => {
      if (typeof loaded !== "boolean") throw new Error("Score preference unavailable");
      if (epoch.current === current) { setValue(loaded); setState("ready"); }
    }).catch(() => { if (epoch.current === current) setState("loadError"); });
    return () => { epoch.current = current + 1; };
  }, [api, attempt]);
  async function save(visible) {
    if (lock.current || value === null) return;
    lock.current = true;
    const current = epoch.current;
    setState("saving");
    try {
      const saved = await api.save(visible);
      if (saved !== visible) throw new Error("Score preference not confirmed");
      if (epoch.current === current) { setValue(saved); setState("saved"); }
    } catch {
      if (epoch.current === current) setState("saveError");
    } finally { if (epoch.current === current) lock.current = false; }
  }
  return <section className="setin-card setin-card--score" aria-labelledby={`${id}-title`}>
    <div className="setin-card__head"><h2 id={`${id}-title`}>{copy.title}</h2><p id={`${id}-note`}>{copy.note}</p><p>{copy.urgent}</p></div>
    {value !== null && <label htmlFor={id}><BusyInput id={id} type="checkbox" role="switch" checked={value} pending={state === "saving"} aria-describedby={`${id}-note`} onChange={event => { void save(event.target.checked); }} /> {copy.label}</label>}
    {["loading", "saving", "saved"].includes(state) && <p role="status">{state === "saved" && api.practice ? copy.practice : copy[state]}</p>}
    {["loadError", "saveError"].includes(state) && <><p role="alert">{copy[state]}</p><BusyButton type="button" onClick={() => setAttempt(previous => previous + 1)}>{copy.retry}</BusyButton></>}
  </section>;
}
