import { readFileSync } from "node:fs";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CameraCheckinScanner } from "../src/components/CameraCheckinScanner.jsx";
import { Assistant } from "../src/components/FloatingControls.jsx";
import { ChoiceDialog } from "../src/components/Dialogs.jsx";
import { PinnedShortcuts } from "../src/components/PinnedShortcuts.jsx";
import { SignaturePad } from "../src/components/SignaturePad.jsx";
import { WorkloadConfiguredHistory } from "../src/components/WorkloadConfiguredHistory.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { NAV_PINS_MAX, NAV_USAGE_SWITCH } from "../src/features/memberHome/navUsage.js";
import { NavUsageSettingsCard } from "../src/features/memberHome/NavUsageSettingsCard.jsx";
import * as checkinQr from "../src/lib/checkinQrDecode.js";
import { t } from "../src/lib/i18n.js";
import { WorkloadView } from "../src/views/WorkloadView.jsx";
import { expectRefusedEveryWay } from "./helpers/blockedPress.js";

afterEach(() => {
  vi.restoreAllMocks();
  window.localStorage.clear();
});

function expectRefusal(button, reason, acted) {
  expect(button).toHaveAttribute("aria-disabled", "true");
  expect(button).toHaveAccessibleDescription(reason);
  button.focus();
  expect(button).toHaveFocus();
  expectRefusedEveryWay(button, reason, acted);
}

describe.each(["en", "es"])("member control feedback (%s)", (lang) => {
  const button = (key) => screen.getByRole("button", { name: t(lang, key) });

  it("keeps a blank draft on a refused send and clears the reason as the member types", () => {
    const onSend = vi.fn();
    render(<LanguageProvider lang={lang}><Assistant onSend={onSend} onClose={vi.fn()} /></LanguageProvider>);
    const composer = screen.getByRole("textbox", { name: t(lang, "compass.askAria") });
    fireEvent.change(composer, { target: { value: "  " } });
    const send = button("guide.send");
    expectRefusal(send, lang === "es" ? "Escribe una pregunta para enviarla." : "Write a question to send.", () => onSend.mock.calls.length > 0);
    expect(composer).toHaveValue("  ");
    fireEvent.change(composer, { target: { value: "Hours?" } });
    expect(send).not.toHaveAttribute("aria-disabled");
    expect(send).not.toHaveAccessibleDescription();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("refuses a blank answer until a choice is made", () => {
    const onSubmit = vi.fn();
    const item = { kind: "pulse", id: "pulse-" + lang, title: "Hours", options: [{ id: "a", label: "A" }] };
    render(<LanguageProvider lang={lang}><ChoiceDialog item={item} onSubmit={onSubmit} onClose={vi.fn()} /></LanguageProvider>);
    const submit = button("dialogs.submitAnswer");
    expectRefusal(submit, lang === "es" ? "Primero elige una respuesta." : "Choose an answer first.", () => onSubmit.mock.calls.length > 0);
    fireEvent.click(screen.getByRole("radio"));
    expect(submit).not.toHaveAttribute("aria-disabled");
    expect(submit).not.toHaveAccessibleDescription();
  });

  it("explains an empty log until an entry can be downloaded", () => {
    const history = (entries) => <LanguageProvider lang={lang}><WorkloadConfiguredHistory entries={entries} /></LanguageProvider>;
    const view = render(history([]));
    const download = button("workload.downloadCsv");
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    try {
      expectRefusal(download, t(lang, "workload.histEmpty"), () => click.mock.calls.length > 0);
    } finally {
      click.mockRestore();
    }
    view.rerender(history([{ id: "one", workedOn: "2026-11-09", counts: { priority: 1 } }]));
    expect(download).not.toHaveAttribute("aria-disabled");
    expect(download).not.toHaveAccessibleDescription();
  });
});

// The last lines of the #15410 follow-up list.
describe.each(["en", "es"])("limits and waits say themselves once (%s)", (lang) => {
  const wrap = (children) => <LanguageProvider lang={lang}>{children}</LanguageProvider>;
  const workload = { entries: [], stats: { enoughData: false, categories: [], tiles: {} }, reminders: { available: false } };
  const step = (label) => {
    const group = within(screen.getByRole("group", { name: label }));
    return {
      down: group.getByRole("button", { name: t(lang, "workload.stepper.decrease", { label }) }),
      up: group.getByRole("button", { name: t(lang, "workload.stepper.increase", { label }) }),
      value: (count) => group.getByText(count),
      note: () => group.queryByRole("alert"),
    };
  };

  it("keeps the lowest-count note off screen until a press at the limit", () => {
    render(wrap(<WorkloadView data={{ workload }} onLogWork={vi.fn()} onSaveReminder={vi.fn()} />));
    const minimum = t(lang, "workload.stepper.minimum");
    const row = step(t(lang, "workload.cat.priority"));
    expect(screen.queryAllByRole("alert")).toEqual([]);
    expect(row.down).toHaveAccessibleDescription(minimum);
    expect(row.up).not.toHaveAttribute("aria-disabled");

    // Reaching the limit is not a press at the limit.
    fireEvent.click(row.up);
    expect(row.down).not.toHaveAccessibleDescription();
    fireEvent.click(row.down);
    expect(row.note()).toBeNull();
    const flash = row.value("0").dataset.pressed;

    fireEvent.click(row.down);
    expect(row.note()).toHaveTextContent(minimum);
    expect(row.value("0").dataset.pressed).toBe(flash);
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    fireEvent.click(row.up);
    expect(row.note()).toBeNull();
    expect(row.value("1")).toBeInTheDocument();
  });

  it("treats the highest count the same way", () => {
    render(wrap(<WorkloadView data={{ workload }} onLogWork={vi.fn()} onSaveReminder={vi.fn()} />));
    fireEvent.click(screen.getByRole("button", { name: t(lang, "workload.partTime") }));
    const hours = step(t(lang, "workload.ptHours"));
    for (let press = 0; press < 80 && !hours.up.hasAttribute("aria-disabled"); press += 1) fireEvent.click(hours.up);
    expect(hours.up).toHaveAccessibleDescription(t(lang, "workload.stepper.maximum"));
    expect(hours.note()).toBeNull();
    fireEvent.click(hours.up);
    expect(hours.note()).toHaveTextContent(t(lang, "workload.stepper.maximum"));
    fireEvent.click(hours.down);
    expect(hours.note()).toBeNull();
    expect(hours.up).not.toHaveAttribute("aria-disabled");
  });

  it("says the camera is being checked, then why it waits for the leave question", async () => {
    let answer;
    vi.spyOn(checkinQr, "cameraScanMode").mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    const camera = (leaving) => wrap(<CameraCheckinScanner disabled={leaving} onCode={vi.fn()} />);
    const view = render(camera(true));
    const checking = screen.getByRole("status");
    expect(checking).toHaveTextContent(t(lang, "steward.scanCameraChecking"));
    expect(checking).toHaveAttribute("aria-busy", "true");
    expect(screen.queryByRole("button")).toBeNull();

    const getUserMedia = vi.fn();
    vi.stubGlobal("navigator", Object.create(navigator, { mediaDevices: { value: { getUserMedia } } }));
    try {
      await act(async () => answer("native"));
      expect(screen.queryByText(t(lang, "steward.scanCameraChecking"))).toBeNull();
      const start = screen.getByRole("button", { name: t(lang, "steward.scanCamera") });
      expectRefusal(start, t(lang, "steward.cameraLeaveFirst"), () => getUserMedia.mock.calls.length > 0);
      view.rerender(camera(false));
      expect(start).not.toHaveAttribute("aria-disabled");
      expect(start).not.toHaveAccessibleDescription();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("ties each shortcut's position, and the last one's rule, to its buttons", () => {
    function Editor({ initial }) {
      const [keys, setKeys] = useState(initial);
      return <PinnedShortcuts keys={keys} onChange={setKeys} onNavigate={vi.fn()} onAsk={vi.fn()} />;
    }
    render(wrap(<Editor initial={["cases", "voting"]} />));
    fireEvent.click(screen.getByRole("button", { name: t(lang, "pinned.customize") }));
    const [first, second] = [t(lang, "nav.myCases"), t(lang, "nav.voting")];
    const up = screen.getByRole("button", { name: t(lang, "pinned.moveUp", { label: first }) });
    expect(up).toBeDisabled();
    expect(up).toHaveAccessibleDescription(t(lang, "pinned.position", { position: 1, count: 2 }));
    const down = screen.getByRole("button", { name: t(lang, "pinned.moveDown", { label: second }) });
    expect(down).toBeDisabled();
    expect(down).toHaveAccessibleDescription(t(lang, "pinned.position", { position: 2, count: 2 }));
    fireEvent.click(screen.getByRole("button", { name: t(lang, "pinned.remove", { label: second }) }));
    const last = screen.getByRole("button", { name: t(lang, "pinned.remove", { label: first }) });
    expect(last).toBeDisabled();
    expect(last).toHaveAccessibleDescription(t(lang, "pinned.keepOne"));
  });

  it("ties the pin limit to every pin button it blocks", () => {
    render(wrap(<NavUsageSettingsCard persist={false} data={{ member: { id: "pins-" + lang }, organizationConfiguration: { switches: { [NAV_USAGE_SWITCH]: true } } }} />));
    const toggles = () => screen.getAllByRole("button").filter((node) => node.hasAttribute("aria-pressed"));
    const limit = t(lang, "navUsage.pinsFull", { max: NAV_PINS_MAX });
    expect(toggles().length).toBeGreaterThan(NAV_PINS_MAX);
    for (let index = 0; index < NAV_PINS_MAX; index += 1) fireEvent.click(toggles()[index]);
    for (const toggle of toggles()) {
      if (toggle.getAttribute("aria-pressed") === "true") {
        expect(toggle).toBeEnabled();
        expect(toggle).not.toHaveAccessibleDescription();
      } else {
        expect(toggle).toBeDisabled();
        expect(toggle).toHaveAccessibleDescription(limit);
      }
    }
    fireEvent.click(toggles()[0]);
    expect(toggles().every((toggle) => !toggle.disabled && !toggle.hasAttribute("aria-describedby"))).toBe(true);
  });

  it("gives an empty signature pad's Clear its own reason", () => {
    const onChange = vi.fn();
    const empty = t(lang, "forms.filing.emptySignature");
    const pad = (value) => wrap(<SignaturePad value={value} onChange={onChange} label="Signature" instructions="Draw"
      clearLabel={t(lang, "forms.filing.clearSignature")} emptyStatus={empty} strokeStatus={(count) => String(count)} />);
    const view = render(pad([]));
    expect(screen.getAllByText(empty)).toHaveLength(1);
    const clear = button("forms.filing.clearSignature");
    expectRefusal(clear, t(lang, "forms.filing.nothingToClear"), () => onChange.mock.calls.length > 0);
    view.rerender(pad([[{ x: 1, y: 1 }, { x: 2, y: 2 }]]));
    expect(clear).not.toHaveAttribute("aria-disabled");
    fireEvent.click(clear);
    expect(onChange).toHaveBeenCalledExactlyOnceWith([]);
  });

  it.each([1, 2])("says once that a reviewed answer is gone, and how to go on (%i picks)", (maxPicks) => {
    const onSubmit = vi.fn();
    const item = {
      kind: "ballot", id: `gone-${lang}-${maxPicks}`, title: "Contract vote", options: [{ id: "a", label: "A" }, { id: "b", label: "B" }],
      ...(maxPicks > 1 ? { maxPicks, maxSelections: maxPicks, selectedOptions: ["gone"] } : { selectedOption: "gone" }),
    };
    render(wrap(<ChoiceDialog item={item} onSubmit={onSubmit} onClose={vi.fn()} />));
    expect(screen.getAllByText(t(lang, "dialogs.ballotAnswerUnavailable"))).toHaveLength(1);
    expectRefusal(button("dialogs.submitVote"), t(lang, "dialogs.ballotChooseAnother"), () => onSubmit.mock.calls.length > 0);
  });

  function button(key) { return screen.getByRole("button", { name: t(lang, key) }); }
});

it("hides a stepper's note only while no press has been refused", () => {
  const css = readFileSync("src/styles.css", "utf8");
  const hiding = css.split("\n").filter((line) => line.includes(".mwl-step") && line.includes(".busy-reason") && line.includes("clip-path"));
  expect(hiding).toHaveLength(1);
  expect(hiding[0]).toMatch(/^\.mwl-step > \.busy-reason:not\(\[role="alert"\]\) \{/);
});
