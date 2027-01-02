import { useCallback, useLayoutEffect, useRef } from "react";
import { BusyTextarea } from "../../components/BusyControls.jsx";
import "./messageBox.css";

// The message box of a direct conversation on Messages: one line that grows
// with the text to about five, then scrolls inside itself (messageBox.css sets
// the most). Enter sends, as the one-line box did; Shift and Enter starts a new
// line. An Enter that picks a word on an input-method keyboard is left alone:
// Safari reports it with key code 229 and no composing flag.
export function MessageBox({ ref, value, onKeyDown, ...props }) {
  const box = useRef(null);
  const attach = useCallback((node) => {
    box.current = node;
    if (typeof ref === "function") ref(node);
    else if (ref) ref.current = node;
  }, [ref]);
  useLayoutEffect(() => {
    const node = box.current;
    if (!node) return undefined;
    const fit = () => {
      node.style.height = "auto";
      node.style.height = `${node.scrollHeight + node.offsetHeight - node.clientHeight}px`;
    };
    fit();
    // The same text wraps differently once the pane changes width.
    let width = node.clientWidth;
    let frame = 0;
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => {
      if (node.clientWidth === width) return;
      width = node.clientWidth;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(fit);
    });
    observer?.observe(node);
    return () => { observer?.disconnect(); cancelAnimationFrame(frame); };
  }, [value]);
  return <BusyTextarea {...props} ref={attach} name="message" rows={1} enterKeyHint="send" value={value}
    onKeyDown={(event) => {
      onKeyDown?.(event);
      if (event.key !== "Enter" || event.shiftKey || event.defaultPrevented || event.nativeEvent.isComposing || event.keyCode === 229) return;
      event.preventDefault();
      // As the one-line box did: Enter presses Send, so a Send that is blocked
      // or already working answers the same way for both.
      event.currentTarget.form?.querySelector('button.inbox-send')?.click();
    }} />;
}
