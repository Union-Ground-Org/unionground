import { useEffect, useId, useState } from "react";
import { useLang } from "../../lib/LanguageContext.jsx";
import { formatCalendarDay } from "../../lib/i18n/zonedDates.js";
import { withLoadDeadline } from "../../lib/loadDeadline.js";

export function MemberLocalProfile({ client, organizationId }) {
  const { t, lang } = useLang();
  const titleId = useId();
  const [response, setResponse] = useState(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    withLoadDeadline(Promise.resolve().then(() => client.rpc("get_member_organization_local_profile", {})))
      .then(({ data, error }) => {
        if (error) throw error;
        if (current) setResponse({ client, data, attempt });
      })
      .catch((error) => {
        if (current) setResponse({ client, failed: !["42501", "PGRST202"].includes(error?.code), attempt });
      });
    return () => { current = false; };
  }, [attempt, client]);

  if (response?.client !== client || response.attempt !== attempt) return null;
  const profile = response.data?.organizationId === organizationId ? response.data : null;
  const rows = profile ? [
    ["localProfile.officeAddress", profile.officeAddress],
    ["localProfile.phone", profile.officePhone],
    ["localProfile.officeHours", profile.officeHours],
    ["localProfile.contractStartsOn", formatCalendarDay(profile.contractStartsOn, lang)],
    ["localProfile.contractEndsOn", formatCalendarDay(profile.contractEndsOn, lang)],
  ].filter(([, value]) => typeof value === "string" && value.trim()) : [];

  if (!rows.length && !response.failed) return null;
  return (
    <section className="card" aria-labelledby={titleId}>
      <h2 id={titleId}>{t("localProfile.memberTitle")}</h2>
      {response.failed ? (
        <>
          <p role="alert">{t("localProfile.memberLoadError")}</p>
          <button className="dialog-secondary" type="button" onClick={() => setAttempt((value) => value + 1)}>{t("app.tryAgain")}</button>
        </>
      ) : (
        <dl>
          {rows.map(([label, value]) => (
            <div key={label}>
              <dt><strong>{t(label)}</strong></dt>
              <dd style={{ whiteSpace: "pre-line", overflowWrap: "anywhere" }}>{value}</dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}
