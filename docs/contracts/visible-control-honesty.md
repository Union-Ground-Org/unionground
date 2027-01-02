# Visible-control honesty contract

`docs/contracts/README.md` lists every area contract.

## Visible-control honesty contract

Binding rule, recorded 2026-09-06 upstream after inert controls on the native
messaging screens came back a second time.

- Every visible native control must have an accessibility role, an
  accessibility label, a handler, and — when it cannot act — an explicit
  disabled state or an honest non-action treatment. A glyph inside a bare
  `View` is not a control; either wire it or remove it.
- Preview-only fixture data must not be able to render as a live persisted
  capability. Gate it on the preview mode rather than relying on the live store
  simply not producing it.
- `tests/mobile-message-controls-contract.test.js` is the standing guard. It is
  a class check, not a point fix: it scans the messaging screens rather than the
  three controls this record happened to name.

### What a person is told: blocked controls, limits and failures

Binding rule, recorded November 22, 2026 upstream, after an audit of that day
found 227 places on the web and the phone where a person got no feedback. It
binds every web and phone screen, not only the
native controls above. A disabled state alone does not meet it.

- (a) **A blocked control states its reason.** A control blocked by what the
  person typed or left out names the unmet rule in words next to it, for
  example "Use at least 24 characters to continue." A busy control is exempt
  but looks different from a blocked one. Two patterns meet it: the shared web
  button's `disabledReason` (`src/components/BusyControls.jsx` and
  `src/components/Button.jsx`), which keeps the button reachable,
  shows the reason beside it and reads it out on press. The shared phone
  button (`apps/mobile/src/components/ui.tsx`) also takes `disabledReason`.
  A button may instead stay pressable and explain the rule on press, as the
  password change form in `src/views/SettingsView.jsx` does.
- (b) **A limit is stated before it is tripped.** A length, format, count or
  file limit is shown before the person reaches it, and input is never cut
  silently. The number comes from the policy constant, never typed.
- (c) **A failure names its cause and keeps what the person typed.** A failed
  save, send or load shows a message that says what happened and what to do
  next, keeps what was typed and offers a retry. A failed load is never shown
  as an empty list, and no connection is reported as no connection.
- (d) **A wait ends.** A wait ends in a result or in an error with a retry.
- (e) **A quiet success is confirmed.** An action that succeeds without a
  visible change says so.

Every message is in each language the screen's strings exist in, sits next
to the control or field it is about, and is announced to a screen reader (a
role or live region on the web, `accessibilityRole` or a live region on the
phone).

The root test reads tracked JSX and TSX under `src/` and
`apps/mobile/src/`. It checks web buttons, components whose name ends in
`Button`, and the phone's Pressable and Touchable controls for rule (a).
An explicit busy state exempts the matching disabled condition. When a
control already explains the rule in visible text that the scanner cannot
link to it, put a `blocked-control: <where the reason is shown>` comment on
the same line immediately before the opening tag or on the line above it.

`node scripts/lib/blocked-control-scan.mjs --list` shows every counted
control. The baseline records each expression and button identity by file,
ignoring line numbers, formatting and identifier spelling. A new occurrence
fails even if an unrelated control is fixed in the same change. An exact
Git rename within the same source tree carries the baseline entries with it.
After fixing or removing a control, run
`node scripts/lib/blocked-control-baseline.mjs --write`. The test compares
the baseline with the default branch, and CI holds the comparison file locally.

The scan reads explicit props and inline prop objects. Review is still
needed for dynamic spreads, other wrappers and whether a reason appears
under every blocked condition. Rules (b) to (e) cannot
be read by a scanner; reviewers check them by walking each screen with wrong
input.

