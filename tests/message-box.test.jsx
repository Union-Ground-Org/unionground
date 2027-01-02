import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { BusyButton } from "../src/components/BusyControls.jsx";
import { MessageBox } from "../src/features/messaging/MessageBox.jsx";

// #15727: the message box grows with its text, and Enter still presses Send.
function show(props = {}, send = {}) {
  const onSubmit = vi.fn((event) => event.preventDefault());
  render(<form onSubmit={onSubmit}>
    <MessageBox aria-label="Message" value="Hello" onChange={() => {}} {...props} />
    <BusyButton type="submit" className="inbox-send" {...send}>Send</BusyButton>
  </form>);
  return { onSubmit, box: screen.getByRole("textbox", { name: "Message" }) };
}

describe("the message box of a direct conversation", () => {
  it("sends on Enter, and not on Shift and Enter or while a word is being composed", () => {
    const { onSubmit, box } = show();
    fireEvent.keyDown(box, { key: "Enter", shiftKey: true });
    fireEvent.keyDown(box, { key: "Enter", isComposing: true });
    // Safari's Enter that ends a word: key code 229, no composing flag.
    fireEvent.keyDown(box, { key: "Enter", keyCode: 229 });
    fireEvent.keyDown(box, { key: "a" });
    expect(onSubmit).not.toHaveBeenCalled();
    fireEvent.keyDown(box, { key: "Enter" });
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it("leaves an Enter another part of the box already used, such as the @mention list", () => {
    const { onSubmit, box } = show({ onKeyDown: (event) => event.preventDefault() });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("answers Enter with the reason while Send is blocked, and does not send twice", () => {
    const { onSubmit, box } = show({ value: "" }, { disabled: true, disabledReason: "Write a message before you send." });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("Write a message before you send.");
  });

  it("does nothing while a send is on its way", () => {
    const { onSubmit, box } = show({}, { pending: true });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(onSubmit).not.toHaveBeenCalled();
  });
});
