# native/ — MMW-based chart preview engine

Adapted from **MikuMikuWorld** by Crash5b (MIT). See `LICENSE-MMW`.

The files under `mmw/` are adapted from MikuMikuWorld's chart preview / effect
system. They have been trimmed for a headless browser build:

- `Rendering/` is a CPU quad recorder instead of the desktop OpenGL renderer.
- `ApplicationConfiguration.h`, `ScoreContext.h`, `ResourceManager` and
  `IOStrings.cpp` are reduced/portable replacements written for this project.
- `WebPreviewDraw.cpp`, `WebSus.cpp`, `Utilities.*` and `web/bindings.cpp` are
  new glue.

The exact MMW revision used is recorded in `MMW_REVISION.txt`.

Build (requires the Emscripten SDK on PATH):

    source ~/emsdk/emsdk_env.sh
    node scripts/build-wasm.mjs

Outputs `src/generated/mmwWasm.js` (the `.wasm` binary is embedded in it,
`SINGLE_FILE=1`).
