# prsk-chart-viewer

A WebAssembly + WebGL2 chart previewer for **Project SEKAI: Colorful Stage!**
charts. The engine is a port of [MikuMikuWorld](https://github.com/crash5band/MikuMikuWorld)'s
chart preview / effect system; the canvas component and its JS/WebGL glue are
extracted from [prsk.cc](https://prsk.cc).

This repository contains **only the canvas and its engine** — no song list,
modals, settings panel or app data layer.

## Contents

| Path | What it is |
| --- | --- |
| `src/components/ChartViewer/MmwCanvas.tsx` | The canvas component (transport controls + rendering host). |
| `src/components/ChartViewer/ChartCombo.tsx` | Combo counter overlay. |
| `src/types/chart.types.ts` | `ChartConfigTypes` and chart/render types. |
| `src/utils/chartUtils.ts` | `formatTime` helper. |
| `src/lib/mmwPlayer.ts` | Wasm lifecycle, chart loading, per-frame render + GL upload. |
| `src/lib/mmwWebgl.ts` | WebGL2 renderer (quad stream → batched draw calls). |
| `src/lib/mmwSounds.ts` | Hit-sound scheduler. |
| `src/lib/mmwBackground.ts` | MMW-style jacket/stage background compositor. |
| `src/generated/` | Prebuilt wasm module (`mmwWasm.js`, wasm embedded) + `.d.ts`. |
| `native/` | C++ engine adapted from MikuMikuWorld + `web/bindings.cpp` (C API). |
| `scripts/build-wasm.mjs` | Emscripten build → `src/generated/mmwWasm.js`. |
| `public/assets/mmw/` | Sprite atlases, effect definitions and hit sounds. |
| `public/images/bg/chart2.png` | Default fallback background. |

## How it works

```
SUS text ─► wasm (native/) ─► CPU quad recorder ─► Float32 quad stream (wasm heap)
                                                          │
                                            WebGL2 batching (src/lib/mmwWebgl.ts)
                                                          │
                                                       <canvas>
```

## Usage

Render `MmwCanvas` with a SUS chart string and a `ChartConfigTypes` config:

```tsx
import MmwCanvas from "./components/ChartViewer/MmwCanvas";
import type { ChartConfigTypes } from "./types/chart.types";

const config: ChartConfigTypes = {
  PLAYBACK: {
    NOTE_SPEED: 10.5,
    AUDIO_OFFSET_SEC: 0,
    SFX_OFFSET_SEC: 0,
    PLAYBACK_SPEED: 1,
    VFX_PROFILE: 1,
    SKIP_FILLER: true,
  },
  AUDIO: {
    ENABLE_MUSIC: true,
    MUSIC_VOLUME: 0.5,
    ENABLE_SFX: true,
    SFX_VOLUME: 0.35,
  },
};

export function Demo({ sus, audioUrl, fillerSec, jacketUrl }: Props) {
  const [isPlaying, setIsPlaying] = useState(false);
  const isPlayingRef = useRef(false);
  isPlayingRef.current = isPlaying;

  return (
    <MmwCanvas
      chartText={sus}
      audioUrl={audioUrl}
      fillerSec={fillerSec}
      config={config}
      isPlaying={isPlaying}
      setIsPlaying={setIsPlaying}
      isPlayingRef={isPlayingRef}
      jacketUrl={jacketUrl}
    />
  );
}
```

The engine loads its runtime assets from `/assets/mmw` (served from
`public/assets/mmw`). The default background is `/images/bg/chart2.png`.

## Building the engine

Requires the [Emscripten SDK](https://emscripten.org/) on `PATH`. The prebuilt
`src/generated/mmwWasm.js` is committed, so you only need this after changing
the C++ under `native/`.

```bash
source ~/emsdk/emsdk_env.sh
node scripts/build-wasm.mjs
```

The `.wasm` binary is embedded in the output (`SINGLE_FILE=1`).

## Credits & license

**Code** is MIT. The engine under `native/` is adapted from **MikuMikuWorld** by
Crash5b (MIT); `LICENSE` is MikuMikuWorld's MIT text and `MMW_REVISION.txt`
records the upstream revision. The canvas/glue code is released under the same
MIT terms — add your own copyright line to `LICENSE` when publishing your fork.

**Assets are not MIT.** The Project SEKAI game assets under
`public/assets/mmw/` and `public/images/bg/chart2.png` are excluded.

Bundled third-party code: DirectXMath and nlohmann/json (MIT; license headers in
`native/vendor/`) and the Emscripten runtime embedded in `src/generated/mmwWasm.js`
(MIT / University of Illinois).
