// Hit-sound scheduler for the MMW preview. Events come from the wasm as
// [time, center, width, kind, flags, endTime, volume] (7 floats each).
// kind: 0 tap, 1 criticalTap, 2 flick, 3 trace, 4 tick, 5 hold loop.
type SoundKey =
  | "perfect"
  | "criticalTap"
  | "flick"
  | "flickCritical"
  | "trace"
  | "traceCritical"
  | "tick"
  | "tickCritical"
  | "holdLoop"
  | "holdLoopCritical";

const SOUND_FILES: Record<SoundKey, string> = {
  perfect: "se_live_perfect.mp3",
  criticalTap: "se_live_critical.mp3",
  flick: "se_live_flick.mp3",
  flickCritical: "se_live_flick_critical.mp3",
  trace: "se_live_trace.mp3",
  traceCritical: "se_live_trace_critical.mp3",
  tick: "se_live_connect.mp3",
  tickCritical: "se_live_connect_critical.mp3",
  holdLoop: "se_live_long.mp3",
  holdLoopCritical: "se_live_long_critical.mp3",
};

const VOLUMES: Record<SoundKey, number> = {
  perfect: 0.75,
  criticalTap: 0.75,
  flick: 0.75,
  flickCritical: 0.8,
  trace: 0.8,
  traceCritical: 0.82,
  tick: 0.9,
  tickCritical: 0.92,
  holdLoop: 0.7,
  holdLoopCritical: 0.7,
};

const LOOKAHEAD_SEC = 0.12;

type HoldLoop = {
  eventIndex: number;
  source: AudioBufferSourceNode;
  endTimeSec: number;
};

export class MmwSounds {
  private buffers = new Map<SoundKey, AudioBuffer>();
  private events: Float32Array = new Float32Array(0);
  private eventCount = 0;
  private cursor = 0;
  private loops: HoldLoop[] = [];
  private gain: GainNode | null = null;
  private keyGains = new Map<SoundKey, GainNode>();
  private context: AudioContext | null = null;
  enabled = true;
  volume = 0.6;

  async load(
    context: AudioContext,
    baseUrl: string,
    onProgress?: (done: number, total: number) => void,
  ) {
    this.context = context;
    this.gain = context.createGain();
    this.gain.gain.value = this.enabled ? this.volume : 0;
    this.gain.connect(context.destination);
    // One gain per sound type, shared by every hit of that type.
    this.keyGains.clear();
    for (const key of Object.keys(SOUND_FILES) as SoundKey[]) {
      const keyGain = context.createGain();
      keyGain.gain.value = VOLUMES[key];
      keyGain.connect(this.gain);
      this.keyGains.set(key, keyGain);
    }
    const entries = Object.entries(SOUND_FILES) as [SoundKey, string][];
    let done = 0;
    await Promise.all(
      entries.map(async ([key, file]) => {
        try {
          const response = await fetch(`${baseUrl}/sound/${file}`);
          const data = await response.arrayBuffer();
          this.buffers.set(key, await context.decodeAudioData(data));
        } catch {
          // Missing sound: skip; preview still works silently.
        }
        done += 1;
        onProgress?.(done, entries.length);
      }),
    );
  }

  setEvents(buffer: Float32Array, count: number) {
    this.events = buffer;
    this.eventCount = count;
    this.cursor = 0;
  }

  setVolume(volume: number, enabled: boolean) {
    this.volume = volume;
    this.enabled = enabled;
    if (this.gain) this.gain.gain.value = enabled ? volume : 0;
  }

  /** Reset the cursor to the first event after `chartTimeSec` and stop loops. */
  seek(chartTimeSec: number) {
    this.stopAll();
    // Events are time-sorted: binary search for the first one after the seek point.
    let lo = 0;
    let hi = this.eventCount;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.eventAt(mid) <= chartTimeSec) lo = mid + 1;
      else hi = mid;
    }
    this.cursor = lo;
  }

  stopAll() {
    for (const loop of this.loops) {
      try {
        loop.source.stop();
        loop.source.disconnect();
      } catch {
        // already stopped
      }
    }
    this.loops = [];
  }

  /** Schedule any events falling within the lookahead window. */
  update(chartTimeSec: number, playbackSpeed: number) {
    const context = this.context;
    if (!context || !this.gain || !this.enabled) return;

    while (this.cursor < this.eventCount) {
      const base = this.cursor * 7;
      const time = this.events[base];
      if (time > chartTimeSec + LOOKAHEAD_SEC) break;
      if (time >= chartTimeSec - 0.02) {
        this.playEvent(context, this.cursor, time, chartTimeSec, playbackSpeed);
      }
      this.cursor += 1;
    }

    // Expire finished hold loops.
    // Expire finished hold loops without allocating a new array each frame.
    const now = chartTimeSec;
    let write = 0;
    for (let read = 0; read < this.loops.length; read += 1) {
      if (this.loops[read].endTimeSec > now) {
        this.loops[write] = this.loops[read];
        write += 1;
      }
    }
    this.loops.length = write;
  }

  private eventAt(index: number) {
    return this.events[index * 7];
  }

  private playEvent(
    context: AudioContext,
    index: number,
    time: number,
    chartTimeSec: number,
    playbackSpeed: number,
  ) {
    const base = index * 7;
    const kind = Math.round(this.events[base + 3]);
    const critical = this.events[base + 4] > 0.5;
    const endTime = this.events[base + 5];
    const delayReal = Math.max(
      0,
      (time - chartTimeSec) / Math.max(playbackSpeed, 0.01),
    );
    const startAt = context.currentTime + delayReal;

    if (kind === 5 && endTime > time) {
      this.playHoldLoop(
        context,
        index,
        critical,
        startAt,
        (endTime - time) / Math.max(playbackSpeed, 0.01),
        endTime,
      );
      return;
    }

    const key = this.resolveOneShot(kind, critical);
    const buffer = this.buffers.get(key);
    const keyGain = this.keyGains.get(key);
    if (!buffer || !keyGain) return;
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = playbackSpeed;
    source.connect(keyGain);
    source.start(startAt);
  }

  private playHoldLoop(
    context: AudioContext,
    index: number,
    critical: boolean,
    startAt: number,
    durationReal: number,
    endTimeSec: number,
  ) {
    const key: SoundKey = critical ? "holdLoopCritical" : "holdLoop";
    const buffer = this.buffers.get(key);
    const keyGain = this.keyGains.get(key);
    if (!buffer || !keyGain) return;
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    const sampleRate = buffer.sampleRate;
    const padding = 3000 / sampleRate;
    const loopStart = Math.min(padding, Math.max(0, buffer.duration * 0.45));
    const loopEnd = Math.max(loopStart + 0.01, buffer.duration - padding);
    source.loopStart = loopStart;
    source.loopEnd = loopEnd;
    source.connect(keyGain);
    source.start(startAt);
    source.stop(startAt + Math.max(durationReal, 0.02));
    source.onended = () => source.disconnect();
    this.loops.push({ eventIndex: index, source, endTimeSec });
  }

  private resolveOneShot(kind: number, critical: boolean): SoundKey {
    switch (kind) {
      case 1:
        return "criticalTap";
      case 2:
        return critical ? "flickCritical" : "flick";
      case 3:
        return critical ? "traceCritical" : "trace";
      case 4:
        return critical ? "tickCritical" : "tick";
      case 0:
      default:
        return "perfect";
    }
  }
}
