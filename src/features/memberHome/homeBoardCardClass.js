// The class names of one Home card, shared by the still board (HomeBoard.jsx)
// and the rearranging board it loads later (HomeBoardInteractive.jsx). It
// lives on its own so the later chunk does not import its loader back, which
// would be an import cycle.
export function homeBoardCardClass(card) {
  return `home-board__card home-board__card--${card.size ?? "half"}`;
}
