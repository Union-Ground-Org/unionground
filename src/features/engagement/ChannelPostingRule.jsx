import { useEffect, useId, useRef, useState } from "react";
import { BusyButton, BusySelect } from "../../components/BusyControls.jsx";
import { useLang } from "../../lib/LanguageContext.jsx";
import { channelPostingSaveRefusalKey } from "../messaging/channelModeration.js";
import { engagementApi } from "./api.js";
import "../../components/button.css";
import "./channelPostingRule.css";

const LABELS = Object.freeze({ members: "channelModeration.rule.members", staff_only: "channelModeration.rule.staffOnly", read_only: "channelModeration.rule.readOnly" });
const MEANINGS = Object.freeze({ members: "channelModeration.rule.membersHelp", staff_only: "channelModeration.rule.staffOnlyHelp", read_only: "channelModeration.rule.readOnlyHelp" });
const known = (mode) => (Object.hasOwn(LABELS, mode) ? mode : "members");

/**
 * Who may post in one channel. The database refuses a post against the
 * saved choice on every way of posting. `maySet` is the server's answer for this
 * reader; anybody else reads the rule. The choice counts once Save is pressed,
 * so moving through the options closes no channel.
 */
export function ChannelPostingRule({ channel, client, maySet, onUpdated }) {
  const { t } = useLang();
  const id = useId();
  // What was saved here counts until the channels are read again.
  const [kept, setKept] = useState(null);
  const saved = kept ?? known(channel.postingMode);
  const [choice, setChoice] = useState(saved);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const working = useRef(false);
  const select = useRef(null);
  useEffect(() => { setKept(null); }, [channel]);
  useEffect(() => { setChoice(saved); }, [saved]);
  if (!maySet) return <p className="channel-rule__line">{t("channelModeration.rule.now", { rule: t(LABELS[saved]) })}</p>;
  async function save(event) {
    event.preventDefault();
    if (working.current || choice === saved) return;
    working.current = true;
    let done = false;
    setBusy(true); setResult(null);
    try {
      // A pause between posts and approval stay without effect; what is stored goes back unchanged.
      await engagementApi.setChannelControls(client, channel.spaceId, { ...channel, postingMode: choice });
      done = true;
      setKept(choice);
      setResult({ key: "channelModeration.rule.saved" });
      select.current?.focus();
    } catch (error) {
      setResult({ key: channelPostingSaveRefusalKey(error), error: true });
    } finally {
      working.current = false;
      setBusy(false);
    }
    if (done) await onUpdated();
  }
  return <form className="channel-rule" onSubmit={save}>
    <label className="channel-rule__label" htmlFor={`${id}-choice`}>{t("channelModeration.rule.label")}</label>
    <BusySelect id={`${id}-choice`} ref={select} className="channel-rule__choice" value={choice} pending={busy} aria-describedby={`${id}-meaning`}
      onChange={(event) => { setChoice(event.target.value); setResult(null); }}>
      {Object.entries(LABELS).map(([mode, key]) => <option key={mode} value={mode}>{t(key)}</option>)}
    </BusySelect>
    <p id={`${id}-meaning`} className="channel-rule__line">{t(MEANINGS[choice])}</p>
    {choice !== saved && <div className="channel-rule__buttons">
      <BusyButton type="submit" className="sg-button" pending={busy}>{t("channelModeration.rule.save")}</BusyButton>
      <BusyButton type="button" className="sg-button sg-button--secondary" pending={busy} onClick={() => { setChoice(saved); setResult(null); select.current?.focus(); }}>{t("channelModeration.cancel")}</BusyButton>
    </div>}
    <p className={result && !result.error ? "channel-rule__line" : "sr-only"} role="status">{result && !result.error ? t(result.key) : ""}</p>
    {result?.error && <p role="alert" className="channel-rule__failure">{t(result.key)}</p>}
  </form>;
}
