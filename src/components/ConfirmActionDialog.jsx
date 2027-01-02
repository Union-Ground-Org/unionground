import { useId } from "react";
import { Dialog } from "./Dialog.jsx";
import { BusyButton } from "./BusyControls.jsx";
import { useLang } from "../lib/LanguageContext.jsx";
import "./confirmAction.css";

// One confirmation for a consequential action (design audit Batch A pattern
// 9; REQ-UG-LOVABLE-AUDIT-WEBAPP-FIXES-20261103): the title asks the
// question naming the action and its object, "What happens" lists the effect,
// then who is affected and whether it can be undone, and the confirm button
// repeats the action. Escape, the close button and Cancel all leave the record
// unchanged. `children` (a field the action needs, such as a reason) sits
// above the buttons, and `confirmDisabled` holds the confirm button until it
// is filled. `confirmHint` says what is missing: it shows beside the buttons
// while the confirm button is held and describes that button, so a greyed-out
// confirm always carries its reason (the BroadcastPublishConfirm pattern; W3a-4). `destructive` draws the confirm button as button system B's
// red-edged destructive kind, for a step that deletes, removes or revokes
// (2.17; record area 3).
export function ConfirmActionDialog({ eyebrow, title, effects = [], affected = null, undo = null, confirmLabel, destructive = false, busy = false, busyLabel = null, closePending = false, confirmDisabled = false, confirmHint = null, children = null, onConfirm, onClose }) {
  const { t } = useLang();
  const hintId = useId();
  const held = Boolean(confirmDisabled && confirmHint);
  return (
    <Dialog eyebrow={eyebrow} title={title} onClose={onClose} closePending={closePending} wide>
      <div className="confirm-action" data-testid="confirm-action">
        {effects.length > 0 && <>
          <h3 className="confirm-action__label">{t("confirmAction.whatHappens")}</h3>
          <ul className="confirm-action__effects">{effects.map((effect) => <li key={effect}>{effect}</li>)}</ul>
        </>}
        {affected && <p className="confirm-action__fact"><strong>{t("confirmAction.affected")}</strong> {affected}</p>}
        {undo && <p className="confirm-action__fact"><strong>{t("confirmAction.undo")}</strong> {undo}</p>}
        {children}
        {held && <p className="confirm-action__hint" id={hintId} data-testid="confirm-action-hint">{confirmHint}</p>}
        <div className="confirm-action__actions">
          <BusyButton type="button" className="dialog-secondary" onClick={onClose} pending={busy}>{t("confirmAction.cancel")}</BusyButton>
          {/* blocked-control: the visible confirmHint above describes the required field via hintId. */}
          <BusyButton type="button" className={destructive ? "dialog-primary dialog-primary--destructive" : "dialog-primary"} onClick={onConfirm} pending={busy} disabled={confirmDisabled} aria-describedby={held ? hintId : undefined}>{busy && busyLabel ? busyLabel : confirmLabel}</BusyButton>
        </div>
      </div>
    </Dialog>
  );
}
