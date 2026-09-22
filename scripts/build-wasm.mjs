// Builds the MikuMikuWorld-based chart preview engine to WebAssembly.
//
// Requires the Emscripten SDK (`em++` on PATH), e.g.:
//   source ~/emsdk/emsdk_env.sh
//
// The native sources under native/mmw are adapted from MikuMikuWorld (MIT,
// (c) Crash5b). The web glue under native/web and the CPU renderer are ours.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const root = path.resolve(import.meta.dirname, "..");
const nativeRoot = path.join(root, "native");
const mmw = path.join(nativeRoot, "mmw");
const generatedDir = path.join(root, "src/generated");

const sources = [
  "mmw/Math.cpp",
  "mmw/MinMax.cpp",
  "mmw/Note.cpp",
  "mmw/Score.cpp",
  "mmw/Tempo.cpp",
  "mmw/Utilities.cpp",
  "mmw/EffectView.cpp",
  "mmw/Particle.cpp",
  "mmw/PreviewData.cpp",
  "mmw/PreviewEngine.cpp",
  "mmw/Rendering/Camera.cpp",
  "mmw/Rendering/Texture.cpp",
  "mmw/NoteSkin.cpp",
  "mmw/WebPreviewDraw.cpp",
  "mmw/ResourceManager.cpp",
  "mmw/SusParser.cpp",
  "mmw/WebSus.cpp",
  "mmw/IOStrings.cpp",
  "web/bindings.cpp",
].map((p) => path.join(nativeRoot, p));

fs.mkdirSync(generatedDir, { recursive: true });

const outGlue = path.join(generatedDir, "mmwWasm.js");

execFileSync(
  "em++",
  [
    ...sources,
    "-std=c++20",
    "-O3",
    "-fexceptions",
    "-D_XM_NO_INTRINSICS_=1",
    // Don't bake absolute local paths into the wasm's __FILE__ strings
    // (assertion / JSON error messages), so the artifact is portable and
    // doesn't leak the build machine's directory layout.
    `-ffile-prefix-map=${root}=.`,
    `-fdebug-prefix-map=${root}=.`,
    "-I",
    mmw,
    "-I",
    path.join(nativeRoot, "vendor/DirectXMath/Inc"),
    "-I",
    path.join(nativeRoot, "vendor"),
    "-s",
    "MODULARIZE=1",
    "-s",
    "EXPORT_ES6=1",
    "-s",
    "ENVIRONMENT=web",
    "-s",
    "ALLOW_MEMORY_GROWTH=1",
    "-s",
    "DISABLE_EXCEPTION_CATCHING=0",
    "-s",
    "STACK_SIZE=4194304",
    "-s",
    "SINGLE_FILE=1",
    "-s",
    "EXPORTED_RUNTIME_METHODS=['ccall','cwrap','UTF8ToString','HEAPF32','HEAPU8']",
    "-s",
    "EXPORTED_FUNCTIONS=['_malloc','_free']",
    "-o",
    outGlue,
  ],
  { cwd: root, stdio: "inherit" },
);

// The wasm binary is embedded in the glue module (SINGLE_FILE=1), so nothing
// else needs copying. Vite bundles/code-splits it like any other module.
console.log("Built src/generated/mmwWasm.js (wasm embedded)");
