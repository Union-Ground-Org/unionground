import { useId, useLayoutEffect, useRef, useState } from "react";
import { useLang } from "../lib/LanguageContext.jsx";
import { runBusyWrite } from "../lib/busyWrite.js";
import { keepFocusNear } from "../lib/focusAfterRemoval.js";
import { BusyButton } from "./BusyControls.jsx";

export function SnapshotReadError({ message, onRetry, buttonClass = "dialog-secondary" }) {
  const { t } = useLang();
  const id = useId();
  const lock = useRef(new Set());
  const [pending, setPending] = useState(false);
  const box = useRef(null);
  const retried = useRef(false);
  // A retry that works removes this notice and the button that was pressed.
  // After one that failed, whoever takes the notice away places the focus.
  useLayoutEffect(() => {
    const node = box.current;
    return () => { if (retried.current) keepFocusNear(node); };
  }, []);
  const retry = () => runBusyWrite(lock, "retry", async () => {
    retried.current = true;
    setPending(true);
    try {
      if (await onRetry() === false) retried.current = false;
    } catch (error) {
      retried.current = false;
      throw error;
    } finally {
      setPending(false);
    }
  });
  return <div ref={box}>
    <p id={id} role="alert">{t(message)}</p>
    {onRetry && <BusyButton type="button" className={buttonClass} pending={pending} aria-describedby={id} onClick={retry}>
      {t(pending ? "app.tryingAgain" : "app.tryAgain")}
    </BusyButton>}
  </div>;
}

export function BallotReceiptsReadError({ retrySnapshot, buttonClass }) {
  return <SnapshotReadError message="voting.receiptsLoadFailed" buttonClass={buttonClass}
    onRetry={retrySnapshot ? () => retrySnapshot("table:member_ballot_receipts") : null} />;
}

export function RewardsBalanceReadError({ retrySnapshot, buttonClass }) {
  return <SnapshotReadError message="rewards.balanceLoadFailed" buttonClass={buttonClass}
    onRetry={retrySnapshot ? () => retrySnapshot("rpc:get_member_rewards_summary") : null} />;
}

export function UlpReadError({ retrySnapshot }) {
  return <SnapshotReadError message="caseworkUlp.memberLoadFailed"
    onRetry={retrySnapshot ? () => retrySnapshot("rpc:get_my_case_ulp_summary") : null} />;
}

export function EventsReadError({ retrySnapshot }) {
  return <SnapshotReadError message="mevents.loadFailed" onRetry={retrySnapshot ? () => retrySnapshot("table:member_events") : null} />;
}

export function OrganizationSurveysReadError({ retrySnapshot, buttonClass }) {
  return <SnapshotReadError message="voting.organizationSurveysLoadFailed" buttonClass={buttonClass}
    onRetry={retrySnapshot ? () => retrySnapshot("rpc:get_member_engagement_snapshot") : null} />;
}
