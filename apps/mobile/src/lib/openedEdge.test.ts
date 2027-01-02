import { expect, it } from 'vitest';
import { edgeControls, openedPath } from './openedEdge';

const all = { add: true, more: true, back: true };

it('holds Add, More and Back where three fit, and leaves Back at the top left where two do', () => {
  expect(edgeControls(152, all)).toEqual({ tools: true, back: true, height: 152 });
  expect(edgeControls(151, all)).toEqual({ tools: true, back: false, height: 100 });
  expect(edgeControls(100, all)).toEqual({ tools: true, back: false, height: 100 });
  // Without More, Back takes its place.
  expect(edgeControls(100, { ...all, more: false })).toEqual({ tools: true, back: true, height: 100 });
});

it('hands everything back to the header with no room for Add and More together', () => {
  expect(edgeControls(99, all)).toEqual({ tools: false, back: false, height: 0 });
  expect(edgeControls(-40, all).tools).toBe(false);
  expect(edgeControls(-40, { add: false, more: false, back: true }).back).toBe(false);
});

it('names the opened screens by path', () => {
  for (const path of ['/conversation/1', '/peer-conversation/1', '/channel/a%20b', '/task-conversation/1', '/task/1', '/issue/1']) expect(openedPath(path)).toBe(true);
  for (const path of ['/messages', '/home', '/issue', '/feature/voting', '/', '', null, undefined]) expect(openedPath(path)).toBe(false);
});
