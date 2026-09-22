// Composes the song jacket onto the default MMW stage background, following
// MikuMikuWorld's ScorePreviewBackground::updateDrawDefaultJacket (MIT):
// the jacket is warped into several masked "windows" on the 2048x2048
// background, then the window frames and floor are drawn over it.

const SIZE = 2048;

// res/editor/spr/stage.txt (index -> rect). Indices match MMW's StageSprite.
const STAGE_SPRITES: Array<[number, number, number, number]> = [
  [0, 0, 2048, 1176], // 0 Sekai stage
  [0, 1176, 2048, 390], // 1 Sekai floor
  [0, 1566, 840, 840], // 2 jacket window
  [840, 2366, 498, 474], // 3 jacket mask
  [0, 2406, 322, 212], // 4 jacket left mask
  [480, 2406, 240, 136], // 5 jacket right mask
  [1248, 1566, 800, 800], // 6 mirror jacket window
  [1520, 2376, 474, 428], // 7 mirror jacket mask
  [480, 2556, 310, 196], // 8 mirror jacket left mask
  [0, 2622, 244, 130], // 9 mirror jacket right mask
];

type Vec2 = [number, number];
type UvQuad = [Vec2, Vec2, Vec2, Vec2];

// Normalized jacket UVs, in MMW's quad order [bottom-right, top-right,
// top-left, bottom-left].
const DEFAULT_JACKET_UV = {
  left: [
    [303.8 / 740, 504.8 / 740],
    [317.5 / 740, 297.7 / 740],
    [5.5 / 740, 278.3 / 740],
    [-8 / 740, 497.4 / 740],
  ] as UvQuad,
  right: [
    [749.5 / 740, 377.7 / 740],
    [738.2 / 740, 188.1 / 740],
    [415.0 / 740, 171.4 / 740],
    [432.1 / 740, 363.9 / 740],
  ] as UvQuad,
  leftMirror: [
    [292.761414 / 740, 247.401382 / 740],
    [310.765869 / 740, 491.944763 / 740],
    [6.892246 / 740, 498.470642 / 740],
    [-6.246704 / 740, 258.264862 / 740],
  ] as UvQuad,
  rightMirror: [
    [733.444458 / 740, 183.954681 / 740],
    [743.541321 / 740, 355.960449 / 740],
    [418.899414 / 740, 332.759491 / 740],
    [410.746246 / 740, 155.907684 / 740],
  ] as UvQuad,
  center: [
    [755.541687 / 740, 744.057861 / 740],
    [739.961182 / 740, -1.859504 / 740],
    [0.043696 / 740, -1.859504 / 740],
    [-17.484388 / 740, 744.057861 / 740],
  ] as UvQuad,
  mirrorCenter: [
    [747.697083 / 740, 2.164453 / 740],
    [743.909424 / 740, 731.297241 / 740],
    [-1.864066 / 740, 731.297241 / 740],
    [3.837242 / 740, 2.164453 / 740],
  ] as UvQuad,
};

// Target rectangles on the 2048x2048 buffer and their alphas (MMW values).
const PANELS: Array<{
  rect: [number, number, number, number];
  uv: UvQuad;
  mask: number;
  alpha: number;
}> = [
  {
    rect: [602, 816, 264, 174],
    uv: DEFAULT_JACKET_UV.left,
    mask: 4,
    alpha: 0.65,
  },
  {
    rect: [1205, 629, 200, 114],
    uv: DEFAULT_JACKET_UV.right,
    mask: 5,
    alpha: 0.65,
  },
  {
    rect: [615, 1170, 256, 162],
    uv: DEFAULT_JACKET_UV.leftMirror,
    mask: 8,
    alpha: 0.35,
  },
  {
    rect: [1186, 1387, 196, 105],
    uv: DEFAULT_JACKET_UV.rightMirror,
    mask: 9,
    alpha: 0.35,
  },
];

const WINDOWS: Array<{
  rect: [number, number, number, number];
  uv: UvQuad;
  mask: number;
  alpha: number;
}> = [
  {
    rect: [824, 666, 400, 384],
    uv: DEFAULT_JACKET_UV.center,
    mask: 3,
    alpha: 0.8,
  },
  {
    rect: [834, 1120, 386, 336],
    uv: DEFAULT_JACKET_UV.mirrorCenter,
    mask: 7,
    alpha: 0.5,
  },
];

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to load image: ${url}`));
    img.src = url;
  });
}

function solve8(matrix: number[][], values: number[]): number[] | null {
  const n = 8;
  const a = matrix.map((row) => [...row]);
  const b = [...values];
  for (let col = 0; col < n; col += 1) {
    let pivot = col;
    for (let row = col + 1; row < n; row += 1) {
      if (Math.abs(a[row][col]) > Math.abs(a[pivot][col])) pivot = row;
    }
    if (Math.abs(a[pivot][col]) < 1e-10) return null;
    [a[col], a[pivot]] = [a[pivot], a[col]];
    [b[col], b[pivot]] = [b[pivot], b[col]];
    const pv = a[col][col];
    for (let c = col; c < n; c += 1) a[col][c] /= pv;
    b[col] /= pv;
    for (let row = 0; row < n; row += 1) {
      if (row === col || Math.abs(a[row][col]) < 1e-12) continue;
      const f = a[row][col];
      for (let c = col; c < n; c += 1) a[row][c] -= f * a[col][c];
      b[row] -= f * b[col];
    }
  }
  return b;
}

// Homography mapping destination pixel coords -> source uv.
function buildHomography(dst: UvQuad, src: UvQuad) {
  const m: number[][] = [];
  const v: number[] = [];
  for (let i = 0; i < 4; i += 1) {
    const [x, y] = dst[i];
    const [u, w] = src[i];
    m.push([x, y, 1, 0, 0, 0, -x * u, -y * u]);
    v.push(u);
    m.push([0, 0, 0, x, y, 1, -x * w, -y * w]);
    v.push(w);
  }
  const h = solve8(m, v);
  if (!h) return null;
  return [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1];
}

function spriteCanvas(
  stage: HTMLImageElement,
  index: number,
  w: number,
  h: number,
) {
  const [sx, sy, sw, sh] = STAGE_SPRITES[index];
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(w));
  canvas.height = Math.max(1, Math.round(h));
  const ctx = canvas.getContext("2d")!;
  ctx.drawImage(stage, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
  return canvas;
}

function maskImageData(
  stage: HTMLImageElement,
  index: number,
  w: number,
  h: number,
) {
  const c = spriteCanvas(stage, index, w, h);
  return c.getContext("2d")!.getImageData(0, 0, c.width, c.height);
}

// Blends the jacket, warped into `rect` by `uv`, masked by the stage mask
// sprite, onto the destination ImageData with the given alpha.
function blendMasked(
  dst: ImageData,
  jacket: ImageData,
  mask: ImageData,
  rect: [number, number, number, number],
  uv: UvQuad,
  alpha: number,
) {
  const [left, top, w, h] = rect;
  const right = left + w;
  const bottom = top + h;
  const dstQuad: UvQuad = [
    [right, bottom],
    [right, top],
    [left, top],
    [left, bottom],
  ];
  const h3 = buildHomography(dstQuad, uv);
  if (!h3) return;

  const jw = jacket.width;
  const jh = jacket.height;
  const jd = jacket.data;
  const md = mask.data;
  const mw = mask.width;
  const dd = dst.data;
  const [a0, a1, a2, a3, a4, a5, a6, a7, a8] = h3;

  const x0 = Math.max(0, left);
  const x1 = Math.min(SIZE, right);
  const y0 = Math.max(0, top);
  const y1 = Math.min(SIZE, bottom);

  for (let py = y0; py < y1; py += 1) {
    const y = py + 0.5;
    for (let px = x0; px < x1; px += 1) {
      const x = px + 0.5;
      const denom = a6 * x + a7 * y + a8;
      if (Math.abs(denom) < 1e-8) continue;
      const u = (a0 * x + a1 * y + a2) / denom;
      const v = (a3 * x + a4 * y + a5) / denom;
      if (u < 0 || u > 1 || v < 0 || v > 1) continue;

      const jx = Math.min(jw - 1, (u * jw) | 0);
      const jy = Math.min(jh - 1, (v * jh) | 0);
      const ji = (jy * jw + jx) * 4;
      const ja = jd[ji + 3];
      if (ja === 0) continue;

      // The mask is rasterised at exactly the rect size, so it maps 1:1.
      if (md[((py - top) * mw + (px - left)) * 4 + 3] < 10) continue;

      const a = (ja / 255) * alpha;
      const di = (py * SIZE + px) * 4;
      dd[di] = dd[di] * (1 - a) + jd[ji] * a;
      dd[di + 1] = dd[di + 1] * (1 - a) + jd[ji + 1] * a;
      dd[di + 2] = dd[di + 2] * (1 - a) + jd[ji + 2] * a;
      dd[di + 3] = 255;
    }
  }
}

/**
 * Generates an object URL for the default MMW background with the given song
 * jacket reflected into it. Caller should revoke the URL when done.
 */
// The stage sheet and default background never change; load them once.
let staticImages: Promise<[HTMLImageElement, HTMLImageElement]> | null = null;
function loadStaticImages() {
  if (!staticImages) {
    staticImages = Promise.all([
      loadImage("/assets/mmw/bg_stage.png"),
      loadImage("/assets/mmw/default.png"),
    ]);
    staticImages.catch(() => {
      staticImages = null; // allow a retry after a failed load
    });
  }
  return staticImages;
}

/**
 * Renders the default MMW background with the given song jacket reflected
 * into it and returns the canvas (upload it with MmwPlayer.setBackgroundSource).
 */
export async function generateJacketBackground(jacketUrl: string) {
  const [[stage, base], jacket] = await Promise.all([
    loadStaticImages(),
    loadImage(jacketUrl),
  ]);

  const canvas = document.createElement("canvas");
  canvas.width = SIZE;
  canvas.height = SIZE;
  const ctx = canvas.getContext("2d")!;
  ctx.drawImage(base, 0, 0, SIZE, SIZE);

  const jacketCanvas = document.createElement("canvas");
  jacketCanvas.width = jacket.width;
  jacketCanvas.height = jacket.height;
  jacketCanvas.getContext("2d")!.drawImage(jacket, 0, 0);
  const jacketData = jacketCanvas
    .getContext("2d")!
    .getImageData(0, 0, jacket.width, jacket.height);

  // Jacket panels.
  let img = ctx.getImageData(0, 0, SIZE, SIZE);
  for (const panel of PANELS) {
    const mask = maskImageData(stage, panel.mask, panel.rect[2], panel.rect[3]);
    blendMasked(img, jacketData, mask, panel.rect, panel.uv, panel.alpha);
  }
  ctx.putImageData(img, 0, 0);

  // Panel mask frames.
  for (const panel of PANELS) {
    ctx.drawImage(
      spriteCanvas(stage, panel.mask, panel.rect[2], panel.rect[3]),
      panel.rect[0],
      panel.rect[1],
    );
  }

  // Window overlays.
  ctx.drawImage(spriteCanvas(stage, 2, 686, 686), 682, 497);
  ctx.globalAlpha = 0.6;
  ctx.drawImage(spriteCanvas(stage, 6, 651, 650), 699, 958);
  ctx.globalAlpha = 1;

  // Center jacket windows.
  img = ctx.getImageData(0, 0, SIZE, SIZE);
  for (const win of WINDOWS) {
    const mask = maskImageData(stage, win.mask, win.rect[2], win.rect[3]);
    blendMasked(img, jacketData, mask, win.rect, win.uv, win.alpha);
  }
  ctx.putImageData(img, 0, 0);
  for (const win of WINDOWS) {
    ctx.drawImage(
      spriteCanvas(stage, win.mask, win.rect[2], win.rect[3]),
      win.rect[0],
      win.rect[1],
    );
  }

  // Floor.
  ctx.globalAlpha = 0.8;
  ctx.drawImage(spriteCanvas(stage, 1, 2048, 390), 0, 1251);
  ctx.globalAlpha = 1;

  return canvas;
}
