import { useLang } from "../../lib/LanguageContext.jsx";

export function MessageLengthHint({ id, value, max, count = value.length }) {
  const { lang, t } = useLang();
  const format = new Intl.NumberFormat(lang);
  const vars = { count: format.format(count), max: format.format(max) };
  const key = count >= max ? "inbox.messageLimitReached"
    : count >= max * 0.9 ? "forms.charCount"
      : "inbox.messageLimit";
  return <small id={id} aria-live="polite" aria-atomic="true">{count > max ? t("tasks.messageTooLong", { max, over: count - max }) : t(key, vars)}</small>;
}
