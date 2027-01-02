import assert from "node:assert/strict";
import {
  already, checklist, ok, checkAttempt, first, fixture, label, offline, resolved, receipt, sentAlert,
  second, wire, type Entrance, type Reply, type Transport,
} from "./emergencyResolveFixture";

type View = {
  text: () => string;
  shown: (words: string) => boolean;
  /** A text field holds exactly this. */
  holds: (words: string) => boolean;
  enabled: (name: string) => boolean;
  edit: (text: string) => Promise<void>;
  press: (name: string) => Promise<void>;
  changeHat: () => Promise<void>;
  /** Reads the page again, as a notice does on the website. */
  reread?: () => Promise<void>;
  settle: (release: () => void) => Promise<void>;
};
type Open = (entry: Entrance, transport: Transport) => Promise<View>;

// The send button. In Spanish the phone names it more shortly than the website.
const PHONE_ALERT_ES = "Avisar ahora al comité";
const alertLabel = (view: View, spanish = false) => !spanish ? "Alert a committee member now"
  : view.shown(PHONE_ALERT_ES) ? PHONE_ALERT_ES : "Alertar a un miembro del comité ahora";

export function scenarios(open: Open, entry: Entrance) {
  const action = label(entry);
  const begin = async (t: Transport) => {
    const view = await open(entry, t);
    assert.ok(view.shown(first), "the original alert must be displayed");
    assert.ok(view.enabled(action), "a deliberate Resolve is available on A");
    return view;
  };
  const finish = async (t: Transport, view: View) => {
    assert.ok(view.shown(second), "a current authorized read must show B");
    assert.ok(!view.shown(first), "the superseded alert must not remain actionable");
    assert.ok(view.enabled(action), "B needs its own working Resolve");
    assert.equal(t.calls.length, 1, "a refresh must not issue a second Resolve");
    t.answer = async () => { t.open = false; return receipt(wire.b); };
    await view.press(action);
    assert.equal(t.calls.length, 2);
    assert.notEqual(t.calls[1]!.p_idempotency_key, t.calls[0]!.p_idempotency_key, "B must not reuse A’s key");
    checkAttempt(t.calls[1]!, wire.b);
  };
  return {
    async kept(lang: string, notified: number, replayed = false) {
      const t = fixture(entry);
      t.spanish = lang === "es";
      t.send = { data: { ...sentAlert, attemptId: replayed ? wire.a : wire.b,
        stewardsNotified: notified, newerKept: true, replayed }, error: null };
      const view = await open(entry, t);
      const draft = "Call me after the shift";
      await view.edit(draft);
      const reads = t.hats.length;
      t.reopen(); // same checklist and clock, newer saved notes
      t.reach = notified;
      await view.press(alertLabel(view, t.spanish));
      assert.equal(t.sends.length, 1);
      assert.equal(t.calls.length, 0);
      assert.ok(t.hats.length > reads);
      assert.doesNotMatch(view.text(), /notes are saved|notas están guardadas|Checklist progress saved|Progreso de la lista guardado/);
      assert.ok(view.shown(draft), "the member's words must survive the refresh");
      if (replayed) {
        assert.match(view.text(), t.spanish ? /Un envío anterior/ : /An earlier send/);
        assert.doesNotMatch(view.text(), /Something newer was already saved|Ya había algo más reciente guardado/);
      } else {
        assert.match(view.text(), t.spanish ? /no se guardaron con/ : /were not saved with/);
        assert.ok(view.shown(second));
        await view.press(t.spanish ? "Seguir con lo que escribí" : "Go on with what I typed");
        assert.ok(view.shown(draft));
      }
      assert.equal(/Urgent committee member alert sent|Alerta urgente enviada|Se envió la alerta urgente/.test(view.text()), notified > 0);
      if (!notified) assert.match(view.text(), t.spanish ? /No se pudo avisar/ : /No committee member could be notified/);
      assert.deepEqual(t.sends[0]!.p_expected, { notes: first, completed_steps: [0], sent: [] });
      assert.equal(t.sends[0]!.p_notes, draft);
      assert.equal(t.sends.length, 1, "reviewing the draft cannot notify anyone");
    },
    // #16060: the server stored what was typed and, below it, the newer notes.
    // `lost`: its answer did not come, and the member asks whether it arrived.
    async bothStored(lang: string, lost = false) {
      const t = fixture(entry);
      t.spanish = lang === "es";
      t.send = lost ? offline : { data: { ...sentAlert, attemptId: wire.b, stewardsNotified: 1, newerKept: false }, error: null };
      const view = await open(entry, t);
      const draft = "Call me after the shift";
      await view.edit(draft);
      t.reopen();
      t.notes = `${draft}\n\n${t.spanish ? "También guardado:" : "Also saved:"}\n${second}`;
      t.reach = 1;
      if (lost) t.unavailable = offline;
      await view.press(alertLabel(view, t.spanish));
      if (lost) {
        t.unavailable = null;
        await view.press(t.spanish ? "Comprobar mi alerta" : "Check my alert");
        assert.doesNotMatch(view.text(), /Something newer was already saved|Ya había algo más reciente guardado/, "its words are stored with it");
      }
      assert.match(view.text(), /Urgent committee member alert sent|Alerta urgente enviada|Se envió la alerta urgente/);
      assert.ok(view.holds(t.notes), "the form holds what is stored: both texts");
      assert.doesNotMatch(view.text(), /What you typed here|Lo que escribiste aquí|Go on with what I typed|Seguir con lo que escribí/);
      assert.equal(t.sends.length, 1);
    },
    async deliberateRetry() {
      const t = fixture(entry);
      t.send = { data: { ...sentAlert, stewardsNotified: 0, replayed: true, newerKept: true }, error: null };
      const view = await open(entry, t);
      const draft = "Meet by the side door";
      await view.edit(draft);
      await view.press(alertLabel(view));
      assert.equal(t.sends.length, 1);
      assert.ok(view.shown(draft));
      assert.doesNotMatch(view.text(), /notes are saved|Urgent committee member alert sent/);
      t.send = { data: { ...sentAlert, attemptId: wire.b }, error: null };
      t.revision = wire.b;
      t.notes = draft;
      t.reach = 1;
      await view.press(alertLabel(view));
      assert.equal(t.sends.length, 2);
      assert.notEqual(t.sends[0]!.p_idempotency_key, t.sends[1]!.p_idempotency_key);
      assert.deepEqual(t.sends[1]!.p_expected, { notes: first, completed_steps: [0], sent: [] });
      assert.equal(t.sends[1]!.p_notes, draft);
      assert.ok(view.shown("Urgent committee member alert sent."));
      assert.ok(view.shown(draft));
      await view.press(action);
      assert.equal(t.calls.length, 1);
      checkAttempt(t.calls[0]!, wire.b);
      assert.equal(t.sends.length, 2);
    },
    async sendReplay() {
      const t = fixture(entry);
      t.send = { data: { ...sentAlert, replayed: true }, error: null };
      const view = await open(entry, t);
      const draft = "Please call the other number";
      await view.edit(draft);
      const reads = t.hats.length;
      await view.press(alertLabel(view));
      assert.equal(t.sends.length, 1);
      assert.equal(t.sends[0]!.p_notes, draft);
      assert.ok(view.shown(draft) && !view.shown("Urgent committee member alert sent."));
      assert.ok(view.shown("Check your latest alert. An earlier send does not confirm that these changes were saved."));
      assert.ok(t.hats.length > reads);
      assert.equal(t.calls.length, 0);
    },
    async overtaken(reply: Reply = receipt(wire.a, true), unreadable = false) {
      const t = fixture(entry);
      let full!: () => void;
      let finishWrite!: () => void;
      t.fullGate = new Promise((done) => { full = done; });
      t.answer = () => new Promise((done) => { finishWrite = () => done(reply); });
      const view = await begin(t);
      await view.press(action);
      t.unavailable = null;
      t.reopen();
      await view.settle(full);
      assert.ok(view.shown(second));
      const reads = t.hats.length;
      if (unreadable) {
        t.unavailable = offline;
        await view.reread?.();
        t.unavailable = null;
        t.notes = second;
      }
      await view.settle(finishWrite);
      assert.ok(t.hats.length > reads, "the press may have closed B, so the page reads again");
      assert.ok(view.shown("The alert changed. Review the latest alert before resolving it."),
        "an answer about a replaced alert is told, not dropped");
      assert.ok(!view.shown("Emergency alert resolved.") && !view.shown("Alert for Alex Member resolved."));
      await finish(t, view);
    },
    // Today's database closes whatever is open on the checklist.
    async overtakenClosed() {
      const t = fixture(entry);
      let full!: () => void;
      let finishWrite!: () => void;
      t.fullGate = new Promise((done) => { full = done; });
      t.answer = () => new Promise((done) => { finishWrite = () => done(receipt(wire.a, true)); });
      const view = await begin(t);
      await view.press(action);
      t.unavailable = null;
      t.reopen();
      await view.settle(full);
      assert.ok(view.shown(second), "B is open on the page");
      t.open = false;
      await view.settle(finishWrite);
      assert.ok(view.shown("The alert changed. Review the latest alert before resolving it."));
      assert.ok(!view.enabled(action), "a closed B does not stay open on the page");
      assert.equal(t.calls.length, 1);
    },
    async staleRead() {
      const t = fixture(entry);
      const view = await begin(t);
      // The server refused A, but the following read still has A.
      await view.press(action);
      assert.ok(view.shown("The alert changed. Review the latest alert before resolving it."));
      assert.ok(!view.enabled(action), "a stale read cannot re-arm A");
      assert.ok(!view.shown("No open alerts"));
      t.reopen();
      t.unavailable = null;
      await view.press("Try again");
      await finish(t, view);
    },
    async lateWorkspace() {
      const t = fixture(entry);
      let release!: () => void;
      t.fullGate = new Promise((done) => { release = done; });
      const view = await begin(t); // short A while the original workspace is still out
      t.fullGate = null;
      t.unavailable = null;
      t.reopen();
      await view.press(action);
      checkAttempt(t.calls[0]!, wire.a);
      assert.ok(view.shown(second));
      t.revision = wire.a;
      t.notes = first; // let the original read return its old A snapshot
      await view.settle(release);
      await finish(t, view);
    },
    async spanish() {
      const t = fixture(entry);
      t.spanish = true;
      const view = await open(entry, t);
      t.reopen();
      await view.press(entry === "own" ? "Marcar alerta como resuelta" : "Resolver alerta");
      assert.ok(view.shown("La alerta cambió. Revisa la alerta más reciente antes de marcarla como resuelta."));
      assert.ok(view.shown(second));
      assert.equal(t.calls.length, 1);
    },
    async mismatched() {
      const t = fixture(entry);
      const view = await begin(t);
      t.answer = async () => { t.reopen(); return receipt(wire.b, true); };
      await view.press(action);
      assert.ok(view.shown("We couldn’t confirm that this alert was resolved. Review the latest alert before trying again."));
      await finish(t, view);
    },
    async transport() {
      const t = fixture(entry);
      const view = await begin(t);
      t.reopen(); // another writer resolved A and the member sent B before this first press
      await view.press(action);
      assert.equal(t.calls.length, 1);
      checkAttempt(t.calls[0]!, wire.a);
    },
    async changed() {
      const t = fixture(entry);
      const view = await begin(t);
      t.reopen();
      await view.press(action);
      assert.ok(!view.shown("Emergency alert resolved.") && !view.shown("Alert for Alex Member resolved."));
      assert.ok(!view.shown("No open alerts"));
      assert.ok(view.shown("The alert changed. Review the latest alert before resolving it."));
      await finish(t, view);
    },
    async control() {
      const t = fixture(entry);
      const view = await begin(t);
      t.answer = async () => { t.reopen(); return already; };
      await view.press(action);
      assert.ok(view.shown(second) && view.enabled(action), "authorized B must remain actionable");
      assert.equal(t.calls.length, 1, "a refusal-triggered refresh must not dispatch for B");
    },
    async retry() {
      const t = fixture(entry);
      const view = await begin(t);
      t.answer = async () => offline;
      await view.press(action);
      assert.equal(t.calls.length, 1);
      assert.ok(t.calls[0]!.p_idempotency_key);
      // A known refusal already triggers a read on Main. Let B be sent
      // between that refusal and the read, identical even down to the notes.
      const before = t.hats.length;
      t.answer = async () => { t.revision = wire.b; return already; };
      await view.press(action);
      assert.equal(t.calls.length, 2);
      assert.deepEqual(t.calls[1], t.calls[0], "retrying A must keep A’s intent");
      assert.ok(t.hats.length > before && view.shown(first) && view.enabled(action),
        "read the replacement before deliberately resolving it");
      t.answer = async () => { t.open = false; return receipt(wire.b); };
      await view.press(action);
      assert.equal(t.calls.length, 3);
      assert.notEqual(t.calls[2]!.p_idempotency_key, t.calls[0]!.p_idempotency_key, "B inherited A’s unanswered key");
      checkAttempt(t.calls[0]!, wire.a);
      checkAttempt(t.calls[2]!, wire.b);
    },
    async legacy() {
      const t = fixture(entry);
      t.revision = undefined;
      const view = await open(entry, t);
      assert.ok(view.shown(first));
      // A database without attempts: the page works as before #16551.
      assert.ok(view.enabled(action), "an alert without an attempt can still be answered");
      t.answer = async () => { t.open = false; return ok({ id: checklist, status: "resolved", resolvedAt: "2026-12-24T07:40:00.000000Z" }); };
      await view.press(action);
      assert.equal(t.calls.length, 1);
      assert.equal(t.calls[0]!.rpc, "resolve_member_emergency_checklist");
      assert.ok(!("p_expected_attempt_id" in t.calls[0]!));
      assert.ok(!view.shown(first) || !view.enabled(action));
    },
    async unknown(reply: Reply) {
      const t = fixture(entry);
      const view = await begin(t);
      t.answer = async () => reply;
      await view.press(action);
      assert.equal(t.calls.length, 1, "no fallback to an unversioned call");
      checkAttempt(t.calls[0]!, wire.a);
    },
    async scope() {
      const t = fixture(entry);
      const view = await begin(t);
      let release!: () => void;
      t.answer = () => new Promise((done) => { release = () => done(already); });
      await view.press(action);
      assert.equal(t.calls.length, 1);
      t.reopen();
      t.memberOnly = true;
      await view.changeHat();
      assert.equal(t.hats.at(-1), "member");
      const reads = t.hats.length;
      await view.settle(release);
      assert.equal(t.calls.length, 1);
      assert.ok(!view.shown(first) && !view.shown(second) && !view.enabled(action));
      assert.ok(!t.hats.slice(reads).includes("steward"), "old committee member continuation reloaded under the new hat");
    },
    async refused(refusal: Reply) {
      const t = fixture(entry);
      const view = await begin(t);
      t.answer = async () => { t.reopen(); t.unavailable = refusal; return already; };
      await view.press(action);
      assert.equal(t.calls.length, 1);
      assert.ok(!view.shown(first) && !view.shown(second) && !view.enabled(action),
        "an access refusal must supersede both the old card and newer short words");
    },
    async late(refusal: Reply) {
      const t = fixture(entry);
      const view = await begin(t);
      let release!: () => void;
      t.shortGate = new Promise<void>((done) => { release = done; });
      t.answer = async () => { t.reopen(); return resolved; };
      await view.press(action);
      assert.equal(t.calls.length, 1);
      assert.ok(t.held, "B's short reply must still be in flight");
      t.shortGate = null;
      t.open = false;
      t.unavailable = refusal;
      await view.press("Try again");
      await view.settle(release);
      const hidden = () => {
        assert.ok(!view.shown(first) && !view.shown(second) && !view.enabled(action), "late short read revived protected words");
        assert.equal(t.calls.length, 1);
      };
      hidden();
      t.unavailable = offline;
      await view.press("Try again");
      hidden();
      t.open = true;
      t.unavailable = null;
      await view.press("Try again");
      await finish(t, view);
    },
    async replay() {
      const t = fixture(entry);
      const view = await begin(t);
      t.answer = async () => {
        t.notes = "Edited words on A";
        t.updatedAt = "2026-12-24T07:38:13.123456Z";
        t.unavailable = offline;
        return resolved;
      };
      await view.press(action);
      if (entry !== "short") {
        t.unavailable = null;
        await view.press("Try again");
      }
      if (view.enabled(action)) await view.press(action);
      assert.equal(t.calls.length, 1, "a replay of A with later edits allowed a duplicate Resolve");
    },
    async recovery() {
      const t = fixture(entry);
      const view = await begin(t);
      t.answer = async () => { t.unavailable = offline; t.reopen(); return resolved; };
      await view.press(action);
      if (entry !== "short") {
        t.unavailable = null;
        await view.press("Try again");
      }
      await finish(t, view);
    },
  };
}
