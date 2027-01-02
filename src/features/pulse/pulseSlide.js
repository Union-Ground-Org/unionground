import { pulseSeries } from "./pulseCharts.js";

export const SLIDE_ROWS = 18;

// One 16:9 slide. Never trim a label or drop a row to make a chart fit.
export async function pulseSlide(report, element) {
  await document.fonts.ready;
  const canvas = document.createElement("canvas");
  canvas.width = 1920;
  canvas.height = 1080;
  const ctx = canvas.getContext("2d");
  const styles = getComputedStyle(element);
  const token = (name) => styles.getPropertyValue(name).trim();
  const ink = token("--sg-color-ink");
  const accent = token(pulseSeries(report.measure, report.series).slice(4, -1));
  const body = token("--sg-font-family-body");
  const width = (text) => ctx.measureText(text).width;
  const lines = (value, limit) => {
    const result = [];
    for (const word of value.split(/\s+/)) {
      if (result.length && width(result.at(-1) + " " + word) <= limit) result[result.length - 1] += " " + word;
      else result.push(word);
    }
    return result;
  };

  ctx.fillStyle = token("--sg-color-card");
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = accent;
  ctx.fillRect(0, 0, canvas.width, 16);
  ctx.fillStyle = ink;
  ctx.textBaseline = "top";
  let top = 56;
  for (const [value, size, weight, font] of [
    [report.heading, 26, 600, body],
    [report.title, 52, 700, token("--sg-font-family-display")],
    [report.detail, 30, 600, body],
    [report.scope, 26, 400, body],
  ]) {
    ctx.font = weight + " " + size + "px " + font;
    for (const line of lines(value, 1760)) {
      if (width(line) > 1760) return null;
      ctx.fillText(line, 80, top);
      top += size + 12;
    }
    top += 8;
  }
  ctx.font = "26px " + body;
  ctx.textBaseline = "alphabetic";
  const source = lines(report.source, 1760);
  const bottom = 1010 - source.length * 34;
  for (const [index, line] of source.entries()) {
    if (width(line) > 1760) return null;
    ctx.fillText(line, 80, bottom + 34 + index * 34);
  }

  const step = (bottom - top) / report.rows.length;
  if (step < 36) return null;
  const size = Math.min(36, Math.floor(step * 0.68));
  const labelFont = "500 " + size + "px " + body;
  const valueFont = "600 " + size + "px " + token("--sg-font-family-mono");
  ctx.font = labelFont;
  const start = 120 + Math.max(...report.rows.map((row) => width(row.label)));
  ctx.font = valueFont;
  const peak = Math.max(1, ...report.rows.map((row) => row.value));
  const span = 1800 - width(String(peak)) - start;
  if (span < 480) return null;
  ctx.textBaseline = "middle";
  for (const [index, { label, value }] of report.rows.entries()) {
    const y = top + (index + 0.5) * step;
    ctx.fillStyle = accent;
    ctx.fillRect(start, y - size / 2, span * (value / peak), size);
    ctx.fillStyle = ink;
    ctx.font = labelFont;
    ctx.textAlign = "left";
    ctx.fillText(label, 80, y);
    ctx.font = valueFont;
    ctx.textAlign = "right";
    ctx.fillText(String(value), 1840, y);
  }
  return new Promise((resolve, reject) => canvas.toBlob((blob) => {
    if (blob) resolve(blob);
    else reject(new Error("PNG unavailable."));
  }, "image/png"));
}
