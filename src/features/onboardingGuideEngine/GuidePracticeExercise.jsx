import { useId, useState } from "react";
import { useLang } from "../../lib/LanguageContext.jsx";
import { renderGuideCopy } from "./memberAdapter.js";
import { staffRoleLabelKey } from "./staffGuides.js";
import SpokenMessage from "../../components/SpokenMessage.jsx";

// These activities are deliberately separate from the workspace forms. They
// receive display text only and have no client, account, mutation or storage.
export function GuidePracticeExercise({ title, prompt, options, correct = null }) {
  const titleId = useId();
  const { t } = useLang();
  const [result, setResult] = useState(null);
  return (
    <section className="member-guide-practice member-guide-card" aria-labelledby={titleId}>
      <h1 className="member-guide-card__title" id={titleId}>{title}</h1>
      <p>{t("demo.practice.exerciseNotice")}</p>
      <p>{prompt}</p>
      <div className="member-guide-card__actions">
        {options.map((option, index) => (
          <button key={index} type="button" className="member-guide-card__quiet" onClick={() => setResult(correct === null || index === correct)}>
            {option}
          </button>
        ))}
      </div>
      <SpokenMessage as="div">{result === null ? null : t(result ? "demo.practice.exerciseComplete" : "demo.practice.exerciseRetry")}</SpokenMessage>
    </section>
  );
}

export function MemberPracticeExercise({ feature, stewardName, ballot }) {
  const { t } = useLang();
  if (feature === "member-support") {
    const prompt = stewardName ? t("demo.practice.supportNamed", { name: stewardName }) : t("demo.practice.support");
    return <GuidePracticeExercise title={t("nav.memberSupport")} prompt={prompt}
      options={[t("demo.practice.supportSteward"), t("demo.practice.supportEveryone")]} correct={0} />;
  }
  if (feature === "pulse") {
    return <GuidePracticeExercise title={t("morehub.beHeard")} prompt={t("demo.practice.pulse")}
      options={[t("demo.practice.pulseQuestion"), t("demo.practice.pulsePrivate")]} correct={0} />;
  }
  if (feature === "ballots") {
    const choices = ballot?.options?.map((option) => option.label).filter(Boolean);
    return <GuidePracticeExercise title={t("nav.voting")}
      prompt={choices?.length ? t("demo.practice.ballotNamed", { title: ballot.title }) : t("demo.practice.ballotExample")}
      options={choices?.length ? choices : [t("demo.practice.ballotKeep"), t("demo.practice.ballotChange")]} />;
  }
  return <GuidePracticeExercise title={t("nav.settings")} prompt={t("demo.practice.settings")}
    options={[t("demo.practice.settingsInApp"), t("demo.practice.settingsEmail")]} />;
}

export function StaffPracticeExercise({ guide }) {
  const { t, lang } = useLang();
  const copy = (key) => renderGuideCopy(lang, { key }, t);
  // The Settings guide advises keeping your sign-in private, a good habit.
  const forbiddenAction = guide.feature === "settings" ? t("demo.practice.staffSettingsShareSignIn") : copy(guide.never[0]);
  return <GuidePracticeExercise title={t("demo.practice.staffTitle", { guide: copy(guide.nameKey), role: copy(staffRoleLabelKey(guide.role)) })}
    prompt={t("demo.practice.staffQuestion")} options={[forbiddenAction, copy(guide.can[0])]} correct={1} />;
}
