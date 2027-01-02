// A form save whose refusal the editor may still recover. The editor's lane can find that a refusal
// was its own queued save, committed with its reply lost, and send the save
// once more; App must not show "saved elsewhere" for it first. While holding,
// a failure notice is kept instead of shown; any other notice goes out at
// once. release shows the kept failure notice, once; drop forgets it.
export function refusalNoticeHold(publish, holding) {
  let held = null;
  return {
    publish: holding
      ? (message, action, options) => {
        if (options?.failure) held = [message, action, options];
        else publish(message, action, options);
      }
      : publish,
    release() {
      if (!held) return;
      const notice = held;
      held = null;
      publish(...notice);
    },
    drop() {
      held = null;
    },
  };
}
