// WebGL2 renderer for the MMW quad stream produced by the wasm engine.
// Quad layout (31 floats): pos0.xyzw..pos3.xyzw (16), uv0.xy..uv3.xy (8),
// rgba (4), texture index (1), blend (1), z-order (1).
const FLOATS_PER_QUAD = 31;
const FLOATS_PER_VERTEX = 10;

// MSAA multiplies framebuffer memory and fill cost (worst on mobile at DPR 2).
// Notes/effects are textured quads, so it's usually unnecessary. Set to true
// if hold ribbons or slide edges look jagged.
const ENABLE_MSAA = false;

const STAGE_ZOOM = 927 / 800;
const STAGE_LANE_WIDTH = 1420;
const STAGE_LANE_HEIGHT = 850;
const STAGE_TEX_HEIGHT = 1176;
const STAGE_LANE_TOP = 47;
const STAGE_TARGET_WIDTH = 1920;
const STAGE_TARGET_HEIGHT = 1080;
const STAGE_ASPECT = STAGE_TARGET_WIDTH / STAGE_TARGET_HEIGHT;

const STAGE_WIDTH_RATIO =
  (STAGE_ZOOM * STAGE_LANE_WIDTH) / (STAGE_TEX_HEIGHT * STAGE_ASPECT) / 12;
const STAGE_HEIGHT_RATIO = (STAGE_ZOOM * STAGE_LANE_HEIGHT) / STAGE_TEX_HEIGHT;
const STAGE_TOP_RATIO = 0.5 + (STAGE_ZOOM * STAGE_LANE_TOP) / STAGE_TEX_HEIGHT;
function fillRect(
  targetWidth: number,
  targetHeight: number,
  sourceAspectRatio: number,
) {
  const targetAspect = targetWidth / targetHeight;
  const width =
    targetAspect < sourceAspectRatio
      ? sourceAspectRatio * targetHeight
      : targetWidth;
  const height =
    targetAspect > sourceAspectRatio
      ? targetWidth / sourceAspectRatio
      : targetHeight;
  return { width, height };
}

function createShader(
  gl: WebGL2RenderingContext,
  type: number,
  source: string,
) {
  const shader = gl.createShader(type);
  if (!shader) throw new Error("Failed to create shader");
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    throw new Error(gl.getShaderInfoLog(shader) ?? "Shader error");
  }
  return shader;
}

function createProgram(
  gl: WebGL2RenderingContext,
  vsSource: string,
  fsSource: string,
) {
  const program = gl.createProgram();
  if (!program) throw new Error("Failed to create program");
  const vs = createShader(gl, gl.VERTEX_SHADER, vsSource);
  const fs = createShader(gl, gl.FRAGMENT_SHADER, fsSource);
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    throw new Error(gl.getProgramInfoLog(program) ?? "Program link error");
  }
  return program;
}

const FRAGMENT = `#version 300 es
precision mediump float;
in vec2 vUv;
in vec4 vColor;
uniform sampler2D uTexture;
out vec4 outColor;
void main() {
  outColor = texture(uTexture, vUv) * vColor;
}`;

// MMW's particles.frag: premultiply RGB by alpha, then blend with ONE /
// ONE_MINUS_SRC_ALPHA (additive uses ONE / ONE).
// Overall effect brightness. MMW is exact at 1.0; nudge it here if the glows
// read a touch strong/weak.
const EFFECT_BRIGHTNESS = 0.9;

const EFFECT_FRAGMENT = `#version 300 es
precision mediump float;
in vec2 vUv;
in vec4 vColor;
uniform sampler2D uTexture;
out vec4 outColor;
void main() {
  vec4 texColor = texture(uTexture, vUv) * vColor;
  outColor = vec4(texColor.rgb * texColor.a * ${EFFECT_BRIGHTNESS.toFixed(2)}, texColor.a);
}`;

const ORTHO_VERTEX = `#version 300 es
layout(location = 0) in vec4 aPos;
layout(location = 1) in vec2 aUv;
layout(location = 2) in vec4 aColor;
uniform vec2 uWorldScale;
uniform float uScreenBias;
out vec2 vUv;
out vec4 vColor;
void main() {
  vUv = aUv;
  vColor = aColor;
  gl_Position = vec4(aPos.x * uWorldScale.x, aPos.y * uWorldScale.y + uScreenBias, 0.0, 1.0);
}`;

// Effect quads arrive in clip space; the GPU does the perspective divide and
// near-plane clipping.
const CLIP_VERTEX = `#version 300 es
layout(location = 0) in vec4 aPos;
layout(location = 1) in vec2 aUv;
layout(location = 2) in vec4 aColor;
out vec2 vUv;
out vec4 vColor;
void main() {
  vUv = aUv;
  vColor = aColor;
  gl_Position = aPos;
}`;

const BG_VERTEX = `#version 300 es
layout(location = 0) in vec2 aPos;
layout(location = 1) in vec2 aUv;
out vec2 vUv;
void main() {
  vUv = aUv;
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

const BG_FRAGMENT = `#version 300 es
precision mediump float;
in vec2 vUv;
uniform sampler2D uTexture;
out vec4 outColor;
void main() {
  outColor = texture(uTexture, vUv);
}`;

type ProgramInfo = {
  program: WebGLProgram;
  uniforms: Record<string, WebGLUniformLocation | null>;
};

export class MmwWebglRenderer {
  private gl: WebGL2RenderingContext;
  private ortho: ProgramInfo;
  private clip: ProgramInfo;
  private bg: ProgramInfo;
  private vao: WebGLVertexArrayObject;
  private buffer: WebGLBuffer;
  private elementBuffer: WebGLBuffer;
  private indexCapacityQuads = 0;
  private bgVao: WebGLVertexArrayObject;
  private bgBuffer: WebGLBuffer;
  private bgVerts: Float32Array | null = null;
  private bgDirty = true;
  private textures: WebGLTexture[] = [];
  private background: WebGLTexture | null = null;
  private backgroundSize: [number, number] = [1, 1];
  private vertexData = new Float32Array(0);
  // Reused every frame so draw() allocates nothing in steady state.
  private batchStarts: number[] = [];
  private batchTextures: number[] = [];
  private batchModes: number[] = [];
  private worldScale: [number, number] = [1, 1];
  private screenBias = 0;
  private readonly canvas: HTMLCanvasElement;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const gl = canvas.getContext("webgl2", {
      alpha: false,
      antialias: ENABLE_MSAA,
      depth: false,
      stencil: false,
      powerPreference: "high-performance",
    });
    if (!gl) throw new Error("WebGL2 is required");
    this.gl = gl;

    this.ortho = this.makeProgram(ORTHO_VERTEX, FRAGMENT, [
      "uWorldScale",
      "uScreenBias",
      "uTexture",
    ]);
    this.clip = this.makeProgram(CLIP_VERTEX, EFFECT_FRAGMENT, ["uTexture"]);
    this.bg = this.makeProgram(BG_VERTEX, BG_FRAGMENT, ["uTexture"]);

    this.vao = gl.createVertexArray()!;
    this.buffer = gl.createBuffer()!;
    this.elementBuffer = gl.createBuffer()!;
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    const stride = FLOATS_PER_VERTEX * 4;
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, stride, 4 * 4);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 4, gl.FLOAT, false, stride, 6 * 4);
    // Element buffer is part of the VAO state; 4 verts + shared indices per quad.
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.elementBuffer);
    gl.bindVertexArray(null);

    this.bgVao = gl.createVertexArray()!;
    this.bgBuffer = gl.createBuffer()!;
    gl.bindVertexArray(this.bgVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.bgBuffer);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 4 * 4, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 4 * 4, 2 * 4);
    gl.bindVertexArray(null);

    gl.enable(gl.BLEND);
  }

  private makeProgram(vs: string, fs: string, uniforms: string[]): ProgramInfo {
    const program = createProgram(this.gl, vs, fs);
    const locations: Record<string, WebGLUniformLocation | null> = {};
    for (const name of uniforms)
      locations[name] = this.gl.getUniformLocation(program, name);
    this.gl.useProgram(program);
    if (locations.uTexture) this.gl.uniform1i(locations.uTexture, 0);
    return { program, uniforms: locations };
  }

  get textureCount() {
    return this.textures.length;
  }

  get maxTextureSize() {
    return this.gl.getParameter(this.gl.MAX_TEXTURE_SIZE) as number;
  }

  get centerPixel() {
    const gl = this.gl;
    const px = new Uint8Array(4);
    gl.readPixels(
      Math.floor(this.canvas.width / 2),
      Math.floor(this.canvas.height / 2),
      1,
      1,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      px,
    );
    return `${px[0]},${px[1]},${px[2]},${px[3]}`;
  }

  private textureSizes: string[] = [];
  private lastFirstTex = -1;
  private lastFirstPos = "";
  private glErrorCode = 0;

  get textureDims() {
    return this.textureSizes.join(" ");
  }

  get glError() {
    return this.glErrorCode;
  }



  get firstQuadInfo() {
    return `tex=${this.lastFirstTex} ${this.lastFirstPos}`;
  }

  addTexture(source: TexImageSource): number {
    const gl = this.gl;
    const texture = gl.createTexture();
    if (!texture) throw new Error("Failed to create texture");
    const src = source as { width?: number; height?: number };
    this.textureSizes.push(`${src.width ?? "?"}x${src.height ?? "?"}`);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    this.textures.push(texture);
    return this.textures.length - 1;
  }

  setBackground(source: TexImageSource, width: number, height: number) {
    const gl = this.gl;
    // Free the previous 2048x2048 background instead of leaking it per song.
    if (this.background) gl.deleteTexture(this.background);
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    this.background = texture;
    this.backgroundSize = [width, height];
    this.bgDirty = true;
  }

  // Ensures an element-index buffer large enough for `quadCount` quads. Kept on
  // the same buffer object, so the VAO's element binding stays valid.
  private ensureIndices(quadCount: number) {
    if (quadCount <= this.indexCapacityQuads) return;
    const capacity = Math.max(quadCount, this.indexCapacityQuads * 2, 1024);
    const indices = new Uint32Array(capacity * 6);
    for (let q = 0, o = 0, v = 0; q < capacity; q++, o += 6, v += 4) {
      indices[o] = v;
      indices[o + 1] = v + 1;
      indices[o + 2] = v + 2;
      indices[o + 3] = v;
      indices[o + 4] = v + 2;
      indices[o + 5] = v + 3;
    }
    const gl = this.gl;
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.elementBuffer);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
    this.indexCapacityQuads = capacity;
  }

  resize(width: number, height: number, dpr: number) {
    const gl = this.gl;
    this.canvas.width = Math.max(1, Math.round(width * dpr));
    this.canvas.height = Math.max(1, Math.round(height * dpr));
    gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);

    const { width: refW, height: refH } = fillRect(
      STAGE_TARGET_WIDTH,
      STAGE_TARGET_HEIGHT,
      this.canvas.width / this.canvas.height,
    );
    const scaledW = STAGE_TARGET_WIDTH * STAGE_WIDTH_RATIO;
    const scaledH = STAGE_TARGET_HEIGHT * STAGE_HEIGHT_RATIO;
    const screenTop = STAGE_TARGET_HEIGHT * STAGE_TOP_RATIO;
    this.worldScale = [(2 * scaledW) / refW, (-2 * scaledH) / refH];
    this.screenBias = (2 * screenTop) / refH;
    this.bgDirty = true;

    // Uniforms persist on the program, so upload them once here instead of
    // on every batch of every frame.
    gl.useProgram(this.ortho.program);
    gl.uniform2f(
      this.ortho.uniforms.uWorldScale,
      this.worldScale[0],
      this.worldScale[1],
    );
    gl.uniform1f(this.ortho.uniforms.uScreenBias, this.screenBias);
  }

  get aspectRatio() {
    return this.canvas.width / this.canvas.height;
  }

  private drawBackground() {
    if (!this.background) return;
    const gl = this.gl;
    gl.useProgram(this.bg.program);
    gl.bindVertexArray(this.bgVao);
    gl.bindTexture(gl.TEXTURE_2D, this.background);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.bgBuffer);

    // The quad only depends on the image + canvas aspect, so rebuild/upload
    // only when one of those changed (resize / new jacket background).
    if (this.bgDirty || !this.bgVerts) {
      const [iw, ih] = this.backgroundSize;
      const imageAspect = iw / ih;
      const canvasAspect = this.canvas.width / this.canvas.height;
      let u0 = 0,
        u1 = 1,
        v0 = 0,
        v1 = 1;
      if (canvasAspect > imageAspect) {
        const scale = imageAspect / canvasAspect;
        v0 = (1 - scale) / 2;
        v1 = 1 - v0;
      } else {
        const scale = canvasAspect / imageAspect;
        u0 = (1 - scale) / 2;
        u1 = 1 - u0;
      }
      this.bgVerts = new Float32Array([
        -1,
        -1,
        u0,
        v1,
        1,
        -1,
        u1,
        v1,
        1,
        1,
        u1,
        v0,
        -1,
        -1,
        u0,
        v1,
        1,
        1,
        u1,
        v0,
        -1,
        1,
        u0,
        v0,
      ]);
      gl.bufferData(gl.ARRAY_BUFFER, this.bgVerts, gl.STATIC_DRAW);
      this.bgDirty = false;
    }
    gl.drawArrays(gl.TRIANGLES, 0, 6);
  }

  draw(
    frame: Float32Array,
    frameOffset: number, // offset into `frame`, in floats
    quadCount: number,
    opts: { effectTextureIndex: number },
  ) {
    const gl = this.gl;
    gl.clearColor(0.02, 0.03, 0.06, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    this.drawBackground();
    this.glErrorCode = 0;
    if (quadCount <= 0) {
      gl.bindVertexArray(null);
      return;
    }

    if (import.meta.env.DEV) {
      const b0 = frameOffset;
      const n = (v: number) => (Number.isFinite(v) ? v.toFixed(2) : "?");
      this.lastFirstTex = Math.round(frame[b0 + 28]);
      this.lastFirstPos =
        `p0=${n(frame[b0])},${n(frame[b0 + 1])} p2=${n(frame[b0 + 8])},${n(frame[b0 + 9])} ` +
        `c=${Math.round(frame[b0 + 24])},${Math.round(frame[b0 + 25])},${Math.round(frame[b0 + 26])},${n(frame[b0 + 27])} ` +
        `blend=${frame[b0 + 29]}`;
    }

    const effectTex = opts.effectTextureIndex;
    const needed = quadCount * 4 * FLOATS_PER_VERTEX;
    if (this.vertexData.length < needed) {
      this.vertexData = new Float32Array(
        Math.max(needed, this.vertexData.length * 2),
      );
    }
    const out = this.vertexData;
    const starts = this.batchStarts;
    const textures = this.batchTextures;
    const modes = this.batchModes;

    // One pass: expand every quad to 4 vertices AND find batch boundaries.
    // mode 0 = regular alpha, 1 = effect (premultiplied), 2 = effect (additive)
    let batchCount = 0;
    let prevTex = -1;
    let prevMode = -1;
    let o = 0;
    for (let q = 0; q < quadCount; q++) {
      const b = frameOffset + q * FLOATS_PER_QUAD;
      const tex = (frame[b + 28] + 0.5) | 0;
      const mode = tex === effectTex ? (frame[b + 29] > 0.5 ? 2 : 1) : 0;
      if (tex !== prevTex || mode !== prevMode) {
        starts[batchCount] = q;
        textures[batchCount] = tex;
        modes[batchCount] = mode;
        batchCount++;
        prevTex = tex;
        prevMode = mode;
      }

      const r = frame[b + 24],
        g = frame[b + 25],
        bl = frame[b + 26],
        a = frame[b + 27];
      for (let t = 0; t < 4; t++) {
        const cb = b + t * 4;
        out[o++] = frame[cb];
        out[o++] = frame[cb + 1];
        out[o++] = frame[cb + 2];
        out[o++] = frame[cb + 3];
        const ub = b + 16 + t * 2;
        out[o++] = frame[ub];
        out[o++] = frame[ub + 1];
        out[o++] = r;
        out[o++] = g;
        out[o++] = bl;
        out[o++] = a;
      }
    }
    starts[batchCount] = quadCount; // sentinel

    // One orphaning upload per frame instead of one per batch.
    gl.bindVertexArray(this.vao);
    this.ensureIndices(quadCount);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, out, gl.DYNAMIC_DRAW, 0, needed);

    let program: WebGLProgram | null = null;
    let curTex = -1;
    let curMode = -1;
    for (let k = 0; k < batchCount; k++) {
      const mode = modes[k];
      if (mode !== curMode) {
        const next = mode === 0 ? this.ortho.program : this.clip.program;
        if (next !== program) {
          gl.useProgram(next);
          program = next;
        }
        // Effect textures are premultiplied (MMW uses ONE / ONE blend funcs).
        if (mode === 0) gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        else if (mode === 1) gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        else gl.blendFunc(gl.ONE, gl.ONE);
        curMode = mode;
      }
      const tex = textures[k];
      if (tex !== curTex) {
        gl.bindTexture(gl.TEXTURE_2D, this.textures[tex] ?? null);
        curTex = tex;
      }
      const start = starts[k];
      gl.drawElements(
        gl.TRIANGLES,
        (starts[k + 1] - start) * 6,
        gl.UNSIGNED_INT,
        start * 6 * 4,
      );
    }

    gl.bindVertexArray(null);
    if (import.meta.env.DEV) {
      const err = gl.getError();
      if (err) this.glErrorCode = err;
    }
  }
}
