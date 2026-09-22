import createMmwModule, { type MmwModule } from "../generated/mmwWasm";
import { MmwWebglRenderer } from "./mmwWebgl";

export type MmwRuntimeConfig = {
  noteSpeed: number;
  mirror: boolean;
  holdAlpha: number;
  guideAlpha: number;
  stageCover: number;
  stageOpacity: number;
  flickAnimation: boolean;
  holdAnimation: boolean;
  simultaneousLine: boolean;
};

export const DEFAULT_MMW_CONFIG: MmwRuntimeConfig = {
  noteSpeed: 10.5,
  mirror: false,
  holdAlpha: 0.74,
  guideAlpha: 0.5,
  stageCover: 0,
  stageOpacity: 1,
  flickAnimation: true,
  holdAnimation: true,
  simultaneousLine: true,
};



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
] as const;

async function loadBitmap(url: string) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Failed to load ${url}`);
  const blob = await response.blob();
  // Straight (unpremultiplied) alpha is required: the effect shader premultiplies
  // itself (like MMW). For ImageBitmap, WebGL ignores UNPACK_PREMULTIPLY_ALPHA,
  // so force straight here to avoid double-premultiplying effect glows.
  return createImageBitmap(blob, { premultiplyAlpha: "none" });
}

const EMPTY_QUADS = new Float32Array(0);
const DRAW_OPTS = { effectTextureIndex: 0 };

export class MmwPlayer {
  private module: MmwModule | null = null;
  private renderer: MmwWebglRenderer | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private assetsBase = "/assets/mmw";
  private effectProfile = 0;
  private staticLoad: Promise<void> | null = null;
  private disposed = false;

  // Raw JSON text per (profile, effect name), so toggling VFX_PROFILE back
  // and forth after the first load never re-hits the network.
  private effectJsonCache = new Map<number, Map<string, string>>();

  // Bound once in init() to skip ccall's per-call ident lookup + args-array
  // allocation on the two functions invoked every animation frame.
  private renderFn: ((t: number) => number) | null = null;
  private quadBufferFn: (() => number) | null = null;

  // Lets render() skip re-issuing a "draw nothing" GL call every frame
  // during silence — only the transition into/out of zero quads matters.
  private lastQuadCount = -1;

  get ready() {
    return this.module !== null && this.renderer !== null;
  }

  async init(
    canvas: HTMLCanvasElement,
    width: number,
    height: number,
    dpr: number,
  ) {
    this.canvas = canvas;
    this.module = await createMmwModule();
    this.renderer = new MmwWebglRenderer(canvas);
    this.renderer.resize(width, height, dpr);
    this.module.ccall("mmw_reset", null, [], []);
    this.module.ccall(
      "mmw_set_effect_aspect",
      null,
      ["number"],
      [this.renderer.aspectRatio],
    );

    // cwrap returns a plain bound function — no ident lookup and no
    // per-call args-array allocation, unlike ccall. Falls back to ccall
    // in render() below if this build doesn't expose cwrap.
    if (this.module.cwrap) {
      this.renderFn = this.module.cwrap<(t: number) => number>(
        "mmw_render",
        "number",
        ["number"],
      );
      this.quadBufferFn = this.module.cwrap<() => number>(
        "mmw_quad_buffer",
        "number",
        [],
      );
    }
  }

  resize(width: number, height: number, dpr: number) {
    if (!this.renderer) return;
    this.renderer.resize(width, height, dpr);
    this.module?.ccall(
      "mmw_set_effect_aspect",
      null,
      ["number"],
      [this.renderer.aspectRatio],
    );
    // Resizing clears the drawing buffer; force the next render() to draw
    // even if there are zero quads (silent intro/outro).
    this.lastQuadCount = -1;
  }
  async loadBackground(url: string) {
    const image = await loadBitmap(url);
    const { width, height } = image;
    this.renderer?.setBackground(image, width, height);
    image.close(); // release the decoded pixels once they're on the GPU
    this.lastQuadCount = -1;
  }

  /** Uploads an already-decoded canvas/bitmap (e.g. the generated jacket stage). */
  setBackgroundSource(source: HTMLCanvasElement | ImageBitmap) {
    this.renderer?.setBackground(source, source.width, source.height);
    this.lastQuadCount = -1;
  }
  /** Loads MMW textures, sprite atlases and the 25 effect definitions once. */
  loadStaticAssets(base?: string) {
    if (base) this.assetsBase = base;
    if (this.staticLoad) return this.staticLoad;
    this.staticLoad = (async () => {
      const mod = this.assertReady();
      const gl = this.assertRenderer();
      const base = this.assetsBase;

      const skins = [
        { name: "notes", png: "notes.png", txt: "notes.txt" },
        {
          name: "longNoteLine",
          png: "longNoteLine.png",
          txt: "longNoteLine.txt",
        },
        {
          name: "touchLine",
          png: "touchLine_eff.png",
          txt: "touchLine_eff.txt",
        },
      ];
      const fetchText = (url: string) => fetch(url).then((r) => r.text());

      // Start every download at once. Only the GPU/wasm registration below
      // must stay sequential, because texture indices depend on the order.
      const [
        effectImg,
        skinAssets,
        [stageImg, stageAtlas],
        transforms,
        effectJson,
      ] = await Promise.all([
        loadBitmap(`${base}/effect/effect.png`),
        Promise.all(
          skins.map(async (skin) => {
            const [img, atlas] = await Promise.all([
              loadBitmap(`${base}/${skin.png}`),
              fetchText(`${base}/${skin.txt}`),
            ]);
            return { skin, img, atlas };
          }),
        ),
        Promise.all([
          loadBitmap(`${base}/stage.png`),
          fetchText(`${base}/stage.txt`),
        ]),
        fetchText(`${base}/effect/transform.txt`),
        this.fetchEffectProfile(0),
      ]);
      if (this.disposed) return;

      // 0: effect particle atlas (name is required by EffectView).
      gl.addTexture(effectImg);
      mod.ccall(
        "mmw_add_texture",
        "number",
        ["string", "number", "number"],
        ["tex_note_common_all_v2", effectImg.width, effectImg.height],
      );
      effectImg.close();

      // 1..3: note skin textures + sprite atlases.
      const indices: number[] = [];
      for (const { skin, img, atlas } of skinAssets) {
        gl.addTexture(img);
        indices.push(
          Number(
            mod.ccall(
              "mmw_add_texture_with_sprites",
              "number",
              ["string", "number", "number", "string"],
              [skin.name, img.width, img.height, atlas],
            ),
          ),
        );
        img.close();
      }

      // 4: stage texture.
      gl.addTexture(stageImg);
      mod.ccall(
        "mmw_add_texture_with_sprites",
        "number",
        ["string", "number", "number", "string"],
        ["stage", stageImg.width, stageImg.height, stageAtlas],
      );
      stageImg.close();

      mod.ccall(
        "mmw_set_note_skin",
        null,
        ["string", "number", "number", "number"],
        ["default", indices[0], indices[1], indices[2]],
      );
      mod.ccall("mmw_load_transforms", "number", ["string"], [transforms]);
      this.applyEffectProfile(effectJson);
    })();
    return this.staticLoad;
  }

  // Raw JSON text per (profile, effect name), cached so toggling VFX_PROFILE
  // back and forth never re-hits the network.
  private fetchEffectProfile(profile: number): Promise<Map<string, string>> {
    const cached = this.effectJsonCache.get(profile);
    if (cached) return Promise.resolve(cached);
    const base = this.assetsBase;
    return Promise.all(
      EFFECT_NAMES.map((name) =>
        fetch(`${base}/effect/${profile}/${name}.json`).then((r) => r.text()),
      ),
    ).then((texts) => {
      const map = new Map<string, string>();
      EFFECT_NAMES.forEach((name, i) => map.set(name, texts[i]));
      if (!this.disposed) this.effectJsonCache.set(profile, map);
      return map;
    });
  }

  private applyEffectProfile(json: Map<string, string>) {
    // The component may have unmounted while fetches were in flight.
    if (this.disposed) return;
    const mod = this.assertReady();
    mod.ccall("mmw_begin_effect_reload", null, [], []);
    for (const name of EFFECT_NAMES) {
      mod.ccall(
        "mmw_load_effect",
        "number",
        ["string", "string"],
        [name, json.get(name)!],
      );
    }
    mod.ccall("mmw_end_effect_reload", null, [], []);
  }

  private async loadEffectProfile(profile: number) {
    this.applyEffectProfile(await this.fetchEffectProfile(profile));
  }

  /** 0 = full VFX, 1 = low (dimmed) VFX profile. */
  async setEffectProfile(profile: number) {
    const next = profile === 1 ? 1 : 0;
    if (next === this.effectProfile) return;
    this.effectProfile = next;
    try {
      await this.loadEffectProfile(next);
    } catch {
      // Keep the previous profile if the new one fails to load.
    }
  }

  setConfig(config: MmwRuntimeConfig) {
    this.assertReady().ccall(
      "mmw_set_config",
      null,
      [
        "number",
        "number",
        "number",
        "number",
        "number",
        "number",
        "number",
        "number",
        "number",
      ],
      [
        config.noteSpeed,
        config.mirror ? 1 : 0,
        config.holdAlpha,
        config.guideAlpha,
        config.stageCover,
        config.stageOpacity,
        config.flickAnimation ? 1 : 0,
        config.holdAnimation ? 1 : 0,
        config.simultaneousLine ? 1 : 0,
      ],
    );
  }

  loadChart(susText: string, noteSpeed: number, mirror: boolean) {
    return (
      Number(
        this.assertReady().ccall(
          "mmw_load_sus",
          "number",
          ["string", "number", "number"],
          [susText, noteSpeed, mirror ? 1 : 0],
        ),
      ) === 1
    );
  }

  render(chartTimeSec: number) {
    const mod = this.assertReady();
    const gl = this.assertRenderer();

    const count = this.renderFn
      ? this.renderFn(chartTimeSec)
      : Number(mod.ccall("mmw_render", "number", ["number"], [chartTimeSec]));

    const ptr =
      count > 0
        ? this.quadBufferFn
          ? this.quadBufferFn()
          : Number(mod.ccall("mmw_quad_buffer", "number", [], []))
        : 0;

    if (count <= 0 || !ptr) {
      // Only issue the "clear" draw on the transition into zero quads.
      if (this.lastQuadCount !== 0) gl.draw(EMPTY_QUADS, 0, 0, DRAW_OPTS);
      this.lastQuadCount = 0;
      return 0;
    }

    // Pass the whole heap plus a float offset: no subarray() view is
    // allocated per frame.
    gl.draw(mod.HEAPF32, ptr >>> 2, count, DRAW_OPTS);
    this.lastQuadCount = count;
    return count;
  }

  get textureCount() {
    return this.renderer?.textureCount ?? 0;
  }

  get maxTextureSize() {
    return this.renderer?.maxTextureSize ?? 0;
  }

  get textureDims() {
    return this.renderer?.textureDims ?? "";
  }

  get centerPixel() {
    return this.renderer?.centerPixel ?? "";
  }

  get firstQuadInfo() {
    return this.renderer?.firstQuadInfo ?? "";
  }

  get glError() {
    return this.renderer?.glError ?? 0;
  }



  get chartEndSec() {
    return Number(
      this.assertReady().ccall("mmw_chart_end_sec", "number", [], []),
    );
  }

  get noteCount() {
    return Number(this.assertReady().ccall("mmw_note_count", "number", [], []));
  }

  /** Sorted combo timestamps (every judged note + hold half-beat ticks). */
  getComboTimes(): Float32Array {
    const mod = this.assertReady();
    const count = Number(mod.ccall("mmw_combo_count", "number", [], []));
    const ptr = Number(mod.ccall("mmw_combo_buffer", "number", [], []));
    if (!ptr || count <= 0) return new Float32Array(0);
    return new Float32Array(mod.HEAPF32.subarray(ptr / 4, ptr / 4 + count));
  }

  /** Copies the hit-event buffer (7 floats per event) out of the wasm heap. */
  getHitEvents(): { data: Float32Array; count: number } {
    const mod = this.assertReady();
    const count = Number(mod.ccall("mmw_hit_event_count", "number", [], []));
    const ptr = Number(mod.ccall("mmw_hit_event_buffer", "number", [], []));
    if (!ptr || count <= 0) return { data: new Float32Array(0), count: 0 };
    const view = mod.HEAPF32.subarray(ptr / 4, ptr / 4 + count * 7);
    return { data: new Float32Array(view), count };
  }

  /**
   * Releases the GL context and drops references to the module/renderer.
   * Safe to call multiple times. After this, other methods throw via
   * assertReady()/assertRenderer() — that's intentional, it catches a
   * stray render() call racing an unmount.
   */
  dispose() {
    if (this.disposed) return;
    this.disposed = true;

    const gl =
      this.canvas?.getContext("webgl2") ??
      this.canvas?.getContext("webgl") ??
      this.canvas?.getContext("experimental-webgl");
    (gl as WebGLRenderingContext | null)
      ?.getExtension("WEBGL_lose_context")
      ?.loseContext();

    this.canvas = null;
    this.renderer = null;
    this.module = null;
  }

  private assertReady() {
    if (!this.module) throw new Error("MmwPlayer not initialized");
    return this.module;
  }

  private assertRenderer() {
    if (!this.renderer) throw new Error("MmwPlayer renderer not initialized");
    return this.renderer;
  }
}
