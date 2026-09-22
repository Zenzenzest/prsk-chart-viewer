export interface SusNote {
  id: string;
  measure: number;
  type: string;
  lane: number;
  channel: string;
  noteAction: number;
  width: number;
  fraction: number;
  isCritical: boolean;
  isFlick: boolean;
  isInvisible: boolean;
  isDecoration: boolean;
  directionalType?: number;
  _posKey?: string;
  hasTap: boolean;
  isPath: boolean;
  isTrace: boolean;
  isNone: boolean;
}

export interface BezierSegment {
  leftCurve: [
    [number, number],
    [number, number],
    [number, number],
    [number, number],
  ];
  rightCurve: [
    [number, number],
    [number, number],
    [number, number],
    [number, number],
  ];
}

export interface BpmEvent {
  measure: number;
  fraction: number;
  bpm: number;
}

export interface TimeSigEvent {
  measure: number;
  beats: number;
}

export interface SpeedEvent {
  measure: number;
  fraction: number;
  speed: number;
}

export interface Bookmark {
  label: string;
  y: number;
}

export interface TimingEventPayload {
  type: "bpm" | "ts" | "speed";
  m: number;
  f: number;
  val: number;
}

export interface TimingPoint {
  time: number;
  vTime: number;
  mPos: number;
  bpm: number;
  beats: number;
  speed: number;
}

export interface RenderEvent {
  time: number;
  type: string;
}

export interface RenderHold {
  start: number;
  end: number;
  isCritical: boolean;
}

export interface RenderNote {
  time: number;
  vTime: number;
  x: number;
  w: number;
  originalW: number;
  img: string;
  isMid: boolean;
  tickImg: string | null;
  flickImg: string | null;
  mirrorX: number;
  isTap: boolean;
  hasHit: boolean;
  isTrace: boolean;
  isCritical: boolean;
  isStandard: boolean;
  isTraceBase: boolean;
  spriteName: string;
  tickSpriteName: string | null;
  flickSpriteName: string | null;
  flickIsLeft: boolean;
  flickIsRight: boolean;
  flickIsDiagonal: boolean;
  hitR: number;
  hitG: number;
  hitB: number;
}

export interface RenderRibbon {
  time1: number;
  time2: number;
  vTime1: number;
  vTime2: number;
  lx1: number;
  rx1: number;
  lx2: number;
  rx2: number;
  isDeco: boolean;
  isYel: boolean;
  holdStartTime: number;
}

export interface MeasureLine {
  num: number;
  time: number;
  vTime: number;
}

export type PlaybackTypes = {
  NOTE_SPEED: number;
  AUDIO_OFFSET_SEC: number;
  SFX_OFFSET_SEC: number;
  PLAYBACK_SPEED: number;
  /** Skip the silent lead-in before the chart starts. */
  SKIP_FILLER?: boolean;
  /** 0 = full VFX, 1 = low (dimmed) VFX profile. */
  VFX_PROFILE?: number;
};

export interface ChartConfigTypes {
  PLAYBACK: PlaybackTypes;
  AUDIO: {
    ENABLE_MUSIC: boolean;
    MUSIC_VOLUME: number;
    ENABLE_SFX: boolean;
    SFX_VOLUME: number;
  };
}
export interface Particle {
  laneX: number;
  s: number;
  alpha: number;
  size: number;
  r: number;
  g: number;
  b: number;
  color?: string;
  velS: number;
  velLx: number;
  isSquare?: boolean;
  yOffset?: number;
  velY?: number;
}
