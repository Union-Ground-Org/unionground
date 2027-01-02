// A form several people share knows the values its person has saved, so that they
// are never called somebody else's change (#15526). Once a read before a save has
// shown another value there, that knowledge is over: when a colleague then stores
// the very value the person had saved before, it is the colleague's, and the save
// stops again.
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { checkBeforeSave, enterField, newerFields, rememberSent, savedEdit, sentFor, stamped, startEdit, storedToName } from "../src/lib/sharedFormEdit.js";
import { SharedEditStop, useSharedFormEdit } from "../src/lib/useSharedFormEdit.js";

const PAGE = { hours: "Old hours", phone: "555-0100" };

// `save` reads `now` first, as every form does: "stopped", or the values it sent.
// The page itself never reads the record again here.
function ownForm() {
  const sent = rememberSent({ sent: [], ids: [] });
  let edit = startEdit(PAGE);
  return {
    enter: (name, value) => { edit = enterField(edit, name, value); },
    save(now, answer = true) {
      const checked = checkBeforeSave(sent.own(edit, now), now);
      edit = sent.take(now)(edit);
      if (checked.clashes.length) return "stopped";
      const values = checked.edit.draft;
      sent.add(checked.edit, now, values);
      if (!answer) return values;
      sent.confirmed();
      edit = savedEdit(edit, values);
      return values;
    },
  };
}
function hookForm() {
  const memory = new Map();
  const { result } = renderHook(() => useSharedFormEdit(PAGE, { memory, id: "one" }));
  return {
    enter: (name, value) => act(() => result.current.enter(name, value)),
    save(now, answer = true) {
      let sent = "stopped";
      act(() => {
        try {
          const { values, answered } = result.current.check(now);
          sent = values;
          if (answer) answered();
        } catch (stop) { if (!(stop instanceof SharedEditStop)) throw stop; }
      });
      return sent;
    },
  };
}

describe.each([["a form with its own copy of the rule", ownForm], ["a form on the shared hook", hookForm]])("the person's own earlier value in %s", (_kind, open) => {
  const hours = (value) => ({ ...PAGE, hours: value });

  it("stops the save again when a colleague stores it after another value", () => {
    const form = open();
    form.enter("hours", "Mornings");
    expect(form.save(PAGE)).toEqual(hours("Mornings"));
    form.enter("hours", "Evenings");
    expect(form.save(hours("Afternoons"))).toBe("stopped");
    expect(form.save(hours("Mornings"))).toBe("stopped");
    // Told about it, the person can still replace it.
    expect(form.save(hours("Mornings"))).toEqual(hours("Evenings"));
  });

  it("is still not called somebody else's while a read lags behind", () => {
    const form = open();
    form.enter("hours", "Mornings");
    form.save(PAGE);
    form.enter("phone", "555-0111");
    // This read is older than the save, the next one is not.
    form.save(PAGE, false);
    form.enter("hours", "Evenings");
    expect(form.save({ ...hours("Mornings"), phone: "555-0111" })).toEqual({ hours: "Evenings", phone: "555-0111" });
  });

  it("stays known through a later save of their own", () => {
    const form = open();
    form.enter("hours", "Mornings");
    form.save(PAGE);
    form.enter("hours", "Evenings");
    expect(form.save(hours("Mornings"))).toEqual(hours("Evenings"));
    form.enter("hours", "Nights");
    // Read before the second save had landed everywhere.
    expect(form.save(hours("Evenings"))).toEqual(hours("Nights"));
  });

  it("stays known when its save got no answer, as it may land late", () => {
    const form = open();
    form.enter("hours", "Mornings");
    form.save(PAGE, false);
    form.enter("hours", "Evenings");
    expect(form.save(hours("Afternoons"))).toBe("stopped");
    expect(form.save(hours("Mornings"))).toEqual(hours("Evenings"));
  });
});

// #16739: an action that fails leaves the form open over the page's older copy.
it("keeps the other fields of a save known when a colleague changed one of them", () => {
  const page = { ...PAGE, archived: false };
  const memory = new Map();
  const open = () => renderHook(() => useSharedFormEdit(page, { memory, id: "one" }));
  const first = open();
  act(() => { first.result.current.enter("hours", "Mornings"); first.result.current.enter("phone", "555-0111"); });
  act(() => { first.result.current.check(page).answered(); });
  first.unmount();
  // Opened again; the page has not read the record since.
  const { result } = open();
  const now = { ...page, hours: "Afternoons", phone: "555-0111" };
  act(() => { result.current.act(now, { archived: true }, "archived", "spaceArchived"); });
  act(() => { result.current.named(Object.assign(new Error("refused"), { code: "42501" })); });
  act(() => result.current.enter("phone", "555-0122"));
  let values;
  act(() => { ({ values } = result.current.check(now)); });
  expect(values).toEqual({ ...now, phone: "555-0122" });
  // The colleague's field is not the person's any more: their old value there is news.
  act(() => result.current.enter("hours", "Nights"));
  expect(() => act(() => { result.current.check({ ...now, hours: "Mornings" }); })).toThrow(SharedEditStop);
});

// #16739: a colleague changed the hours and put the old number back. The person's own
// number stored again after that is the colleague's, and stops the next save.
it("does not call a number the person's own that somebody else put back and stored again", () => {
  const page = { hours: "Evenings", phone: "000" };
  const kept = { sent: [], ids: [] };
  let form = rememberSent(kept);
  let edit = enterField(enterField(startEdit(page), "hours", "Mornings"), "phone", "111");
  form.add(edit, page, { ...edit.draft });
  form.confirmed();
  // Opened again; the page has not read the record since.
  form = rememberSent(kept);
  edit = enterField(startEdit(page), "hours", "Nights");
  const look = (now) => { const { clashes } = checkBeforeSave(form.own(edit, now), now); edit = form.take(now)(edit); return clashes; };
  expect(look({ hours: "Afternoons", phone: "000" })).toEqual(["hours"]);
  edit = enterField(edit, "phone", "333");
  expect(look({ hours: "Afternoons", phone: "111" })).toEqual(["phone"]);
});

// #16739: the page's own read can be older than the read just before a save. When it
// lands after that save was stopped, the field is not called somebody else's change to
// the value the person had saved themselves. Only the words change: what a save sends
// and where it stops stays as it was, with one more stop for a value not named yet.
describe.each([
  ["a form with its own copy of the rule", (memory, page) => {
    const sent = rememberSent(sentFor(memory, "one"));
    let edit = startEdit(page);
    return {
      enter: (name, value) => { edit = enterField(edit, name, value); },
      page(read) { edit = sent.follow(read)(edit); },
      save(now, answer = true) {
        const back = sent.changedBack(now);
        const checked = checkBeforeSave(sent.own(edit, now), now);
        edit = sent.take(now)(edit);
        if (back) { sent.clear(); return "stopped"; }
        if (checked.clashes.length) return "stopped";
        sent.add(checked.edit, now, checked.edit.draft);
        if (!answer) return checked.edit.draft;
        sent.confirmed();
        edit = savedEdit(edit, checked.edit.draft);
        return checked.edit.draft;
      },
      warned: () => newerFields(edit).map((name) => [name, storedToName(edit)[name]]),
    };
  }],
  ["a form on the shared hook", (memory, page) => {
    const { result, rerender } = renderHook(({ read }) => useSharedFormEdit(read, { memory, id: "one" }), { initialProps: { read: page } });
    return {
      enter: (name, value) => act(() => result.current.enter(name, value)),
      page: (read) => rerender({ read }),
      save(now, answer = true) {
        let sent = "stopped";
        act(() => {
          try { const { values, answered } = result.current.check(now); sent = values; if (answer) answered(); }
          catch (stop) { if (!(stop instanceof SharedEditStop)) throw stop; }
        });
        return sent;
      },
      warned: () => result.current.clashes.map((name) => [name, result.current.toName[name]]),
    };
  }],
])("a page read older than the read before a save in %s", (_kind, open) => {
  const hours = (value) => ({ ...PAGE, hours: value });
  // Saved Mornings, a colleague stored Afternoons, and the next save was stopped for it.
  function stopped(memory = new Map()) {
    const form = open(memory, PAGE);
    form.enter("hours", "Mornings");
    form.save(PAGE);
    form.enter("hours", "Evenings");
    expect(form.save(hours("Afternoons"))).toBe("stopped");
    expect(form.warned()).toEqual([["hours", "Afternoons"]]);
    return form;
  }

  it("leaves the colleague's value in the warning, however often that page comes", () => {
    const form = stopped();
    form.page(hours("Mornings"));
    form.page(hours("Mornings"));
    expect(form.warned()).toEqual([["hours", "Afternoons"]]);
    expect(form.save(hours("Afternoons"))).toBe("stopped");
    expect(form.warned()).toEqual([["hours", "Afternoons"]]);
    expect(form.save(hours("Afternoons"))).toEqual(hours("Evenings"));
  });

  it("names the colleague's value in a form opened again since the stop", () => {
    const memory = new Map();
    stopped(memory);
    const form = open(memory, PAGE);
    form.enter("hours", "Nights");
    form.page(hours("Mornings"));
    expect(form.warned()).toEqual([["hours", "Afternoons"]]);
    expect(form.save(hours("Afternoons"))).toBe("stopped");
  });

  // The page was right, and the warning has named another value.
  it("stops the save once more when a colleague has stored that very value since", () => {
    const form = stopped();
    form.page(hours("Mornings"));
    expect(form.save(hours("Mornings"))).toBe("stopped");
    expect(form.warned()).toEqual([["hours", "Mornings"]]);
    expect(form.save(hours("Mornings"))).toEqual(hours("Evenings"));
  });

  it("still takes in what else the page read, and a value nobody here had saved", () => {
    const form = stopped();
    form.enter("phone", "555-0122");
    form.page({ hours: "Mornings", phone: "555-0199" });
    expect(form.warned()).toEqual([["hours", "Afternoons"], ["phone", "555-0199"]]);
    form.page({ hours: "Weekends", phone: "555-0199" });
    expect(form.warned()).toEqual([["hours", "Weekends"], ["phone", "555-0199"]]);
  });

  it("does not name anybody after a save without an answer was changed back", () => {
    const form = open(new Map(), PAGE);
    form.enter("hours", "Mornings");
    form.save(stamped(PAGE, 1), false);
    form.enter("hours", "Evenings");
    expect(form.save(stamped(PAGE, 3))).toBe("stopped");
    form.page(hours("Mornings"));
    expect(form.warned()).toEqual([]);
  });

  it("does not name an older own value after a newer own save, and still stops for it", () => {
    const form = stopped();
    expect(form.save(hours("Afternoons"))).toEqual(hours("Evenings"));
    form.enter("hours", "Nights");
    form.page(hours("Mornings"));
    expect(form.warned()).toEqual([]);
    expect(form.save(hours("Mornings"))).toBe("stopped");
    expect(form.warned()).toEqual([["hours", "Mornings"]]);
  });

  // From the review of the first version, which put the page's value back over a
  // colleague's: they restored the person's last hours after the page had read others.
  it.each([["another field alone", "phone", "555-0122", hours("Evenings")], ["other hours", "hours", "Nights", "stopped"]])("never puts a late page's hours over a colleague's, saving %s", (_what, field, value, sent) => {
    const form = open(new Map(), PAGE);
    form.enter("hours", "Mornings");
    form.save(PAGE);
    form.page(hours("Mornings"));
    form.page(hours("Afternoons"));
    form.enter("hours", "Evenings");
    expect(form.save(hours("Afternoons"))).toEqual(hours("Evenings"));
    form.page(hours("Mornings"));
    form.page(hours("Mornings"));
    form.enter(field, value);
    expect(form.save(hours("Evenings"))).toEqual(sent === "stopped" ? sent : { ...sent, [field]: value });
  });
});
