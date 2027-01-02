// A block beside a signature box that keeps the most room it has needed at
// its width. The line that says why a button waits goes at the first touch;
// without its room the box moved under the pointer and the first stroke was
// saved with a hook. Use as a ref: <div ref={keepRoom}>.
export function keepRoom(node) {
  if (!node || typeof ResizeObserver !== "function") return undefined;
  let width = null;
  let room = 0;
  const observer = new ResizeObserver(() => {
    const now = getComputedStyle(node);
    if (now.width !== width) {
      width = now.width;
      room = 0;
      node.style.minHeight = "";
    }
    const height = Number.parseFloat(getComputedStyle(node).height) || 0;
    if (height <= room) return;
    room = height;
    node.style.minHeight = `${height}px`;
  });
  observer.observe(node);
  return () => observer.disconnect();
}
