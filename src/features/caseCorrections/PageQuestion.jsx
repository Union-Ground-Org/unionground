import { createPortal } from "react-dom";
import { ConfirmActionDialog } from "../../components/ConfirmActionDialog.jsx";

// A question over the whole page. The case list and its cards move with a
// transform, which would hold a dialog drawn inside them to their own box, so
// this one is drawn at the app's level, inside its theme, and above an open
// case window (the same place as useCaseLeaveQuestion).
export function PageQuestion({ portalClassName, ...props }) {
  const question = <ConfirmActionDialog {...props} />;
  return createPortal(portalClassName ? <div className={portalClassName}>{question}</div> : question, document.querySelector(".sg-app") ?? document.body);
}
