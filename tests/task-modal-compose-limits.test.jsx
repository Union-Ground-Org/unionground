// The Work task dialog's private message and comment composers (UX audit of
// the task composers): a maxLength cut a long paste off silently, the counter
// counted UTF-16 units of the untrimmed text, and Send and Add comment were
// disabled with no reason. Both now keep every character, count what the
// server counts (code points of the trimmed text, up to 2000;
// src/lib/shared-core/taskMessageLimit.js), announce when the text is over the limit,
// and name why Send or Add comment cannot act, in English and Spanish.
import { act, cleanup, fireEvent, render, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TaskModal } from "../src/views/TaskModal.jsx";
import { LanguageProvider, useLang } from "../src/lib/LanguageContext.jsx";
import { catalogue } from "../src/lib/i18n.js";
import { clearDeviceParityState } from "../src/lib/deviceParity.js";
import { endMessageDraftSession } from "../src/lib/messageDrafts.js";
import { TASK_MESSAGE_MAX, taskMessageBlock, taskMessageLength } from "../src/lib/shared-core/taskMessageLimit.js";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";

const { member } = fallbackData;
const task = { ...fallbackData.tasks[0], id: "task-compose-limit-proof", createdBy: "creator-1", assigneeId: member.id };
const fill = (text, values) => text.replace(/\{(\w+)\}/g, (whole, name) => (name in values ? String(values[name]) : whole));

function Harness({ onSendMessage, onAddComment }) {
  const { lang, t } = useLang();
  return <TaskModal task={task} chapterId={member.chapterId} memberId={member.id}
    onClose={vi.fn()} onUpdate={vi.fn()} onSendMessage={onSendMessage} onAddComment={onAddComment} lang={lang} t={t} />;
}

const surfaces = {
  message: {
    toggle: "tasks.privateMessages", placeholder: "tasks.messagePlaceholder",
    submit: (copy) => copy["tasks.sendMessage"], needs: "tasks.messageNeedsText", tooLong: "tasks.messageTooLong",
  },
  comment: {
    toggle: "kanban.comments", placeholder: "tasks.commentPlaceholder",
    submit: (copy) => copy["tasks.addComment"], needs: "tasks.commentNeedsText", tooLong: "tasks.commentTooLong",
  },
};

function open(kind, lang) {
  const onSendMessage = vi.fn(async () => ({ id: "message-saved" }));
  const onAddComment = vi.fn(async () => ({ id: "comment-saved" }));
  const copy = catalogue[lang];
  const surface = surfaces[kind];
  const view = render(<LanguageProvider lang={lang}><Harness onSendMessage={onSendMessage} onAddComment={onAddComment} /></LanguageProvider>);
  const scope = within(view.container);
  const toggle = scope.getByRole("button", { name: new RegExp(copy[surface.toggle]) });
  if (toggle.getAttribute("aria-expanded") !== "true") fireEvent.click(toggle);
  const box = scope.getByPlaceholderText(copy[surface.placeholder]);
  const form = box.closest("form");
  const button = within(form).getByRole("button", { name: new RegExp(surface.submit(copy)) });
  const counter = form.ownerDocument.getElementById(box.getAttribute("aria-describedby"));
  const liveStatus = () => [...form.querySelectorAll('[aria-live="polite"][aria-atomic="true"]')].map((node) => node.textContent).join(" ");
  return {
    copy, surface, box, form, button, counter, liveStatus,
    sent: kind === "message" ? onSendMessage : onAddComment,
    // A paste lands as one change event carrying the whole text.
    paste: (text) => fireEvent.change(box, { target: { value: text } }),
    press: () => act(async () => { fireEvent.click(button); }),
    submit: () => act(async () => { fireEvent.submit(form); }),
  };
}

afterEach(() => { cleanup(); clearDeviceParityState(); endMessageDraftSession(); });

describe("task message limit policy", () => {
  it("counts the code points of the trimmed text the composers send, as char_length(btrim(body)) does", () => {
    expect(TASK_MESSAGE_MAX).toBe(2000);
    expect(taskMessageLength("  hola  ")).toBe(4);
    expect(taskMessageLength("😀".repeat(3))).toBe(3);
    expect(taskMessageBlock(" \n\t ")).toBe("empty");
    expect(taskMessageBlock(`  ${"😀".repeat(TASK_MESSAGE_MAX)}  `)).toBeNull();
    expect(taskMessageBlock("a".repeat(TASK_MESSAGE_MAX + 1))).toBe("tooLong");
  });
});

describe.each(["en", "es"])("task dialog composer limits in %s", (lang) => {
  describe.each(["message", "comment"])("the %s composer", (kind) => {
    it("states the limit before it is reached and names why it cannot act while empty or blank", async () => {
      const dialog = open(kind, lang);
      expect(dialog.box).not.toHaveAttribute("maxlength");
      expect(dialog.counter).toHaveTextContent(fill(dialog.copy["tasks.composeCount"], { count: 0, max: 2000 }));
      expect(dialog.button).toHaveAttribute("aria-disabled", "true");
      expect(dialog.form).toHaveTextContent(dialog.copy[dialog.surface.needs]);
      dialog.paste("   \n\t  ");
      expect(dialog.counter).toHaveTextContent(fill(dialog.copy["tasks.composeCount"], { count: 0, max: 2000 }));
      expect(dialog.button).toHaveAttribute("aria-disabled", "true");
      expect(dialog.form).toHaveTextContent(dialog.copy[dialog.surface.needs]);
      await dialog.press();
      await dialog.submit();
      expect(dialog.sent).not.toHaveBeenCalled();
      expect(within(dialog.form).getByRole("alert")).toHaveTextContent(dialog.copy[dialog.surface.needs]);
      expect(dialog.box).toHaveValue("   \n\t  ");
    });

    it("keeps a paste past the limit whole, announces how far over it is, and sends once shortened", async () => {
      const dialog = open(kind, lang);
      const long = "a".repeat(2050);
      dialog.paste(long);
      expect(dialog.box).toHaveValue(long);
      const reason = fill(dialog.copy[dialog.surface.tooLong], { max: 2000, over: 50 });
      expect(dialog.counter).toHaveTextContent(fill(dialog.copy["tasks.composeCount"], { count: 2050, max: 2000 }));
      expect(dialog.box).toHaveAttribute("aria-invalid", "true");
      expect(dialog.liveStatus()).toContain(reason);
      expect(dialog.button).toHaveAttribute("aria-disabled", "true");
      await dialog.press();
      await dialog.submit();
      expect(dialog.sent).not.toHaveBeenCalled();
      expect(within(dialog.form).getByRole("alert")).toHaveTextContent(reason);
      expect(dialog.box).toHaveValue(long);

      // One over still refuses; exactly the limit sends the trimmed text.
      dialog.paste(`  ${"a".repeat(2001)}  `);
      expect(dialog.liveStatus()).toContain(fill(dialog.copy[dialog.surface.tooLong], { max: 2000, over: 1 }));
      const exact = "a".repeat(2000);
      dialog.paste(`  ${exact}  `);
      expect(dialog.liveStatus()).not.toContain(reason);
      expect(dialog.box).not.toHaveAttribute("aria-invalid");
      expect(dialog.button).not.toHaveAttribute("aria-disabled");
      await dialog.press();
      expect(dialog.sent).toHaveBeenCalledTimes(1);
      expect(dialog.sent.mock.calls[0][1]).toBe(exact);
    });

    it("accepts 2000 emoji, which a UTF-16 maxLength refused at 1000", async () => {
      const dialog = open(kind, lang);
      const emoji = "😀".repeat(2000);
      dialog.paste(emoji);
      expect(dialog.box).toHaveValue(emoji);
      expect(dialog.counter).toHaveTextContent(fill(dialog.copy["tasks.composeCount"], { count: 2000, max: 2000 }));
      expect(dialog.button).not.toHaveAttribute("aria-disabled");
      await dialog.press();
      expect(dialog.sent).toHaveBeenCalledTimes(1);
      expect(dialog.sent.mock.calls[0][1]).toBe(emoji);
    });
  });
});
