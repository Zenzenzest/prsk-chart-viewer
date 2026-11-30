import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import createMmwModule from "../../src/generated/mmwWasm.js";

// Guards the preview against a #TIL (hi-speed) line whose entry list ends with
// a trailing separator, e.g. `#TIL00: "0'0:1.000, "` as song 797 exports.
// The empty token used to be parsed as a hi-speed change of 0 at tick 0, which
// zeroed every note's visual time: all notes drew stacked on the judgement line
// from the first frame on, in every difficulty.
const ROOT = path.resolve(import.meta.dirname, "../..");
const ASSETS = path.join(ROOT, "public/assets/mmw");
const FIXTURES = path.join(ROOT, "tests/fixtures/chart-viewer");

// Mirrors EFFECT_NAMES in src/components/ChartViewer/MmwCanvas.tsx: EffectView
// needs the loaded effect definitions before it can initialise.
const EFFECT_NAMES = [
  "fx_lane_critical",
  "fx_lane_critical_flick",
  "fx_lane_default",
  "fx_note_normal_gen",
  "fx_note_normal_aura",
  "fx_note_critical_normal_gen",
  "fx_note_critical_normal_aura",
  "fx_note_flick_gen",
  "fx_note_flick_aura",
  "fx_note_critical_flick_gen",
  "fx_note_critical_flick_aura",
  "fx_note_long_gen",
  "fx_note_long_aura",
  "fx_note_critical_long_gen",
  "fx_note_critical_long_aura",
  "fx_note_flick_flash",
  "fx_note_critical_flick_flash",
  "fx_note_long_hold_via_aura",
  "fx_note_critical_long_hold_via_aura",
  "fx_note_trace_aura",
  "fx_note_critical_trace_aura",
  "fx_note_hold_aura",
  "fx_note_long_hold_gen",
  "fx_note_critical_long_hold_gen_aura",
  "fx_note_critical_long_hold_gen",
];

const read = (...segments) => fs.readFileSync(path.join(...segments), "utf8");

// Same asset registration order as the player's loadStaticAssets, minus the GPU.
async function loadModule() {
  const mod = await createMmwModule();
  mod.ccall("mmw_reset", null, [], []);
  mod.ccall("mmw_add_texture", "number", ["string", "number", "number"], [
    "tex_note_common_all_v2",
    2048,
    2048,
  ]);

  const skin = (name) =>
    Number(
      mod.ccall(
        "mmw_add_texture_with_sprites",
        "number",
        ["string", "number", "number", "string"],
        [name, 2048, 2048, read(ASSETS, `${name}.txt`)],
      ),
    );

  const notes = skin("notes");
  const longNote = skin("longNoteLine");
  const touchLine = skin("touchLine_eff");
  skin("stage");

  mod.ccall("mmw_set_note_skin", null, ["string", "number", "number", "number"], [
    "default",
    notes,
    longNote,
    touchLine,
  ]);
  mod.ccall("mmw_load_transforms", "number", ["string"], [
    read(ASSETS, "effect/transform.txt"),
  ]);

  mod.ccall("mmw_begin_effect_reload", null, [], []);
  for (const name of EFFECT_NAMES) {
    mod.ccall("mmw_load_effect", "number", ["string", "string"], [
      name,
      read(ASSETS, "effect/0", `${name}.json`),
    ]);
  }
  mod.ccall("mmw_end_effect_reload", null, [], []);
  return mod;
}

const mod = await loadModule();

const loadChart = (text) =>
  Number(
    mod.ccall("mmw_load_sus", "number", ["string", "number", "number"], [
      text,
      10.5,
      0,
    ]),
  );

// Draw calls for one chart time; 1 is the stage alone, more than that means
// notes are on screen.
const quadsAt = (seconds) =>
  Number(mod.ccall("mmw_render", "number", ["number"], [seconds]));

const render = (file, seconds) => {
  assert.equal(loadChart(read(FIXTURES, file)), 1, `${file} must parse`);
  return seconds.map(quadsAt);
};

const TIMES = [0, 0.2, 1.5, 5];

test("a trailing separator in the hi-speed list does not move notes to the start", () => {
  // Both exports describe the same chart, so they must draw the same frames.
  assert.deepEqual(
    render("hi_speed_trailing_comma.txt", TIMES),
    render("hi_speed_clean.txt", TIMES),
  );
});

test("notes stay off screen until they are due", () => {
  // The first note lands on measure 1 (1.846 s at 130 BPM) and is on screen for
  // roughly half a second before that.
  const [stageOnly] = render("hi_speed_clean.txt", [0]);
  const [nearHit] = render("hi_speed_clean.txt", [1.5]);

  assert.ok(stageOnly > 0, "the stage always draws");
  assert.ok(
    nearHit > stageOnly,
    `notes must appear near their hit time (stage only: ${stageOnly}, at 1.5 s: ${nearHit})`,
  );
});

test("hi-speed changes are still applied", () => {
  const clean = read(FIXTURES, "hi_speed_clean.txt");
  const loadWithSpeed = (speed) =>
    assert.equal(
      loadChart(
        clean.replace("#TIL00: \"0'0:1.000\"", `#TIL00: "0'0:${speed}"`),
      ),
      1,
      `TIL speed ${speed} must parse`,
    );

  const [stageOnly] = render("hi_speed_clean.txt", [0]);

  // Slower notes travel for longer, so they are already on screen at 0 s.
  loadWithSpeed("0.25");
  assert.ok(
    quadsAt(0) > stageOnly,
    `0.25x should show notes early (${quadsAt(0)} vs ${stageOnly})`,
  );

  // Faster notes reach the judgement line later: the taps visible at 1.5 s at
  // 1x must not be on screen yet at 2x.
  loadWithSpeed("2.0");
  assert.equal(quadsAt(1.5), stageOnly, "2x should keep the notes off screen longer");
});
