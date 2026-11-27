import test from "node:test";
import assert from "node:assert/strict";

import {
  chartTimeAt,
  sfxTimeAt,
} from "../../src/components/ChartViewer/playbackTime.ts";

test("converts transport time to chart time with the filler and audio offset", () => {
  assert.equal(chartTimeAt(10, 2, 0.05), 8.05);
});

test("the audio offset can move the chart backwards", () => {
  assert.equal(chartTimeAt(10, 2, -0.5), 7.5);
});

test("hit sounds add their own offset on top of the chart time", () => {
  assert.equal(sfxTimeAt(10, 2, 0.05, 0.1), 8.15);
});

test("a zero SFX offset leaves hit sounds on the chart time", () => {
  assert.equal(sfxTimeAt(10, 2, 0.05, 0), chartTimeAt(10, 2, 0.05));
});

test("the SFX offset can move hit sounds backwards", () => {
  assert.equal(sfxTimeAt(10, 2, 0, -0.3), 7.7);
});
