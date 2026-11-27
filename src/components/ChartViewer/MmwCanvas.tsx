import { useCallback, useEffect, useRef, useState } from "react";
import type { ChartConfigTypes } from "../../types/chart.types";
import { MmwPlayer, DEFAULT_MMW_CONFIG } from "../../lib/mmwPlayer";
import { MmwSounds } from "../../lib/mmwSounds";
import { formatTime } from "../../utils/chartUtils";
import ChartCombo from "./ChartCombo";
import { generateJacketBackground } from "../../lib/mmwBackground";
import { chartTimeAt, sfxTimeAt } from "./playbackTime";

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  if (error && typeof error === "object" && "message" in error) {
    return String((error as { message: unknown }).message);
  }
  try {
    return JSON.stringify(error) ?? String(error);
  } catch {
    return String(error);
  }
}

function countUpTo(times: Float32Array, target: number) {
  let lo = 0;
  let hi = times.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (times[mid] <= target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
// Owns its own state so combo ticks re-render only this node, never MmwCanvas.
function ComboBridge({ comboRef }: { comboRef: React.RefObject<number> }) {
  const [combo, setCombo] = useState(0);
  const lastRef = useRef(0);

  useEffect(() => {
    let raf = 0;
    const tick = () => {
      const next = comboRef.current ?? 0;
      if (next !== lastRef.current) {
        lastRef.current = next;
        setCombo(next);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [comboRef]);

  return <ChartCombo combo={combo} />;
}
type MmwCanvasProps = {
  chartText: string;
  audioUrl: string | null;
  fillerSec: number;
  config: ChartConfigTypes;
  isPlaying: boolean;
  setIsPlaying: (playing: boolean) => void;
  isPlayingRef: React.RefObject<boolean>;
  backgroundUrl?: string;
  jacketUrl?: string | null;
};

export default function MmwCanvas({
  chartText,
  audioUrl,
  fillerSec,
  config,
  isPlaying,
  setIsPlaying,
  isPlayingRef,
  backgroundUrl = "/images/bg/chart2.png",
  jacketUrl,
}: MmwCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const playerRef = useRef<MmwPlayer | null>(null);
  const [ready, setReady] = useState(false);
  const [soundsReady, setSoundsReady] = useState(false);
  const [bgmReady, setBgmReady] = useState(false);
  const [chartLoaded, setChartLoaded] = useState(false);
  const [loadingMessage, setLoadingMessage] = useState("Initializing engine…");
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [songDuration, setSongDuration] = useState(0);
  const soundsRef = useRef<MmwSounds | null>(null);
  const comboTimesRef = useRef<Float32Array>(new Float32Array(0));
  const comboRef = useRef(0);
  const loadErrorRef = useRef<string | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const bgmBufferRef = useRef<AudioBuffer | null>(null);
  const bgmGainRef = useRef<GainNode | null>(null);
  const sourceRef = useRef<AudioBufferSourceNode | null>(null);
  const pauseTimeRef = useRef(0);
  const audioStartRef = useRef(0);
  const wallStartRef = useRef(0);
  const prevPlayingRef = useRef(false);
  const lastUiRef = useRef(0);
  const framesRef = useRef(0);
  const fpsLastRef = useRef(0);
  const fpsTotalStartRef = useRef(0);
  const fpsTotalFramesRef = useRef(0);
  const fpsMinRef = useRef(Infinity);

  // Transport bar is driven by refs so the rAF loop never re-renders this tree.
  const seekInputRef = useRef<HTMLInputElement>(null);
  const timeTextRef = useRef<HTMLDivElement>(null);
  const fpsTextRef = useRef<HTMLDivElement>(null);
  const engineTimeRef = useRef(0);
  const songDurationRef = useRef(0);
  const comboCursorRef = useRef(0);

  // Skips redundant GL work when the timeline is frozen and nothing invalidated.
  const lastRenderedRef = useRef(Number.NaN);
  const invalidateRef = useRef(true);

  const setEngineTime = useCallback((time: number) => {
    engineTimeRef.current = time;
    const dur = songDurationRef.current;
    if (seekInputRef.current) {
      seekInputRef.current.value = String(Math.min(time, dur || time));
    }
    if (timeTextRef.current) {
      timeTextRef.current.textContent = `${formatTime(time)}/${formatTime(dur)}`;
    }
  }, []);

  const configRef = useRef(config);
  configRef.current = config;
  useEffect(() => {
    songDurationRef.current = songDuration;
    setEngineTime(engineTimeRef.current);
  }, [songDuration, setEngineTime]);
  // Initialize engine + static assets once.
  useEffect(() => {
    let disposed = false;
    const canvas = canvasRef.current;
    const wrapper = wrapperRef.current;
    if (!canvas || !wrapper) return;

    const setup = async () => {
      try {
        const player = new MmwPlayer();
        const rect = wrapper.getBoundingClientRect();
        setLoadingMessage("Loading engine…");
        await player.init(
          canvas,
          rect.width || 1280,
          rect.height || 720,
          Math.min(window.devicePixelRatio || 1, 2),
        );
        setLoadingMessage("Loading textures & effects…");
        await player.loadStaticAssets();
        if (disposed) return;

        // The canvas is ready as soon as the engine + assets are up; sounds
        // load in the background so the stage isn't blocked on audio decoding.
        playerRef.current = player;
        setReady(true);

        const ctx = audioCtxRef.current ?? new AudioContext();
        audioCtxRef.current = ctx;
        const sounds = new MmwSounds();
        soundsRef.current = sounds;
        setLoadingMessage("Loading sound effects…");
        sounds
          .load(ctx, "/assets/mmw", (done, total) =>
            setLoadingMessage(`Loading sound effects (${done}/${total})`),
          )
          .then(() => {
            if (!disposed) {
              sounds.setVolume(
                configRef.current.AUDIO.SFX_VOLUME,
                configRef.current.AUDIO.ENABLE_SFX,
              );
              setSoundsReady(true);
            }
          })
          .catch(() => undefined);
      } catch (error) {
        if (!disposed) setLoadError(errorMessage(error));
      }
    };
    void setup();

    return () => {
      disposed = true;
      if (sourceRef.current) sourceRef.current.onended = null;
      sourceRef.current?.stop();
      sourceRef.current?.disconnect();
      sourceRef.current = null;
      soundsRef.current?.stopAll();
      soundsRef.current = null;
      void audioCtxRef.current?.close();
      audioCtxRef.current = null;
      playerRef.current?.dispose?.();
      playerRef.current = null;
    };
  }, []);

  // Build the background: MMW-style default stage with the song jacket
  // reflected into it, or the static fallback image.
  useEffect(() => {
    const player = playerRef.current;
    if (!player || !ready) return;
    let cancelled = false;
    const fallback = () =>
      player.loadBackground(backgroundUrl).catch(() => undefined);
    const apply = async () => {
      if (!jacketUrl) {
        await fallback();
      } else {
        try {
          const canvas = await generateJacketBackground(jacketUrl);
          if (cancelled) return;
          // Straight to the GPU: no PNG encode/decode, no blob URL to revoke.
          player.setBackgroundSource(canvas);
        } catch {
          if (cancelled) return;
          await fallback();
        }
      }
      if (!cancelled) invalidateRef.current = true;
    };
    void apply();
    return () => {
      cancelled = true;
    };
  }, [ready, jacketUrl, backgroundUrl]);
  // Load chart whenever it changes.
  useEffect(() => {
    const player = playerRef.current;
    if (!player || !ready) return;
    setChartLoaded(false);
    setLoadingMessage("Loading chart…");
    const ok = player.loadChart(
      chartText,
      configRef.current.PLAYBACK.NOTE_SPEED,
      false,
    );
    if (!ok) {
      setLoadError("Failed to parse chart");
      return;
    }
    setChartLoaded(true);
    player.setConfig({
      ...DEFAULT_MMW_CONFIG,
      noteSpeed: configRef.current.PLAYBACK.NOTE_SPEED,
    });
    songDurationRef.current = fillerSec + player.chartEndSec;
    setSongDuration(songDurationRef.current);
    const hits = player.getHitEvents();
    soundsRef.current?.setEvents(hits.data, hits.count);

    // Combo timeline (judged notes + hold half-beat ticks) from the wasm.
    comboTimesRef.current = player.getComboTimes();
    comboRef.current = 0;
    comboCursorRef.current = 0;
    invalidateRef.current = true;
    soundsRef.current?.setVolume(
      configRef.current.AUDIO.SFX_VOLUME,
      configRef.current.AUDIO.ENABLE_SFX,
    );
    const start = configRef.current.PLAYBACK.SKIP_FILLER ? fillerSec : 0;
    const playback = configRef.current.PLAYBACK;
    soundsRef.current?.seek(
      sfxTimeAt(
        start,
        fillerSec,
        playback.AUDIO_OFFSET_SEC,
        playback.SFX_OFFSET_SEC,
      ),
    );
    setLoadError(null);
    pauseTimeRef.current = start;
    setEngineTime(start);
    player.render(chartTimeAt(start, fillerSec, playback.AUDIO_OFFSET_SEC));
  }, [chartText, ready, fillerSec]);

  // Push config changes to the engine.
  useEffect(() => {
    playerRef.current?.setConfig({
      ...DEFAULT_MMW_CONFIG,
      noteSpeed: config.PLAYBACK.NOTE_SPEED,
    });
    invalidateRef.current = true;
  }, [config.PLAYBACK.NOTE_SPEED]);

  // Push SFX volume/enable to the sound scheduler.
  useEffect(() => {
    soundsRef.current?.setVolume(
      config.AUDIO.SFX_VOLUME,
      config.AUDIO.ENABLE_SFX,
    );
  }, [config.AUDIO.SFX_VOLUME, config.AUDIO.ENABLE_SFX]);

  // Push BGM enable/volume to the BGM gain.
  useEffect(() => {
    if (bgmGainRef.current) {
      bgmGainRef.current.gain.value = config.AUDIO.ENABLE_MUSIC
        ? config.AUDIO.MUSIC_VOLUME
        : 0;
    }
  }, [config.AUDIO.ENABLE_MUSIC, config.AUDIO.MUSIC_VOLUME]);

  // VFX profile: 0 = high (full alpha), 1 = low (dimmed effect set).
  useEffect(() => {
    if (!ready) return;
    void playerRef.current?.setEffectProfile(
      config.PLAYBACK.VFX_PROFILE === 1 ? 1 : 0,
    );
    invalidateRef.current = true;
  }, [ready, config.PLAYBACK.VFX_PROFILE]);

  // Apply live playback-speed changes to the running BGM source without
  // jumping the timeline: re-anchor at the current time, then change rate.
  const prevSpeedRef = useRef(config.PLAYBACK.PLAYBACK_SPEED);
  useEffect(() => {
    const newSpeed = config.PLAYBACK.PLAYBACK_SPEED;
    const oldSpeed = prevSpeedRef.current;
    if (newSpeed === oldSpeed) return;
    prevSpeedRef.current = newSpeed;
    if (!isPlayingRef.current) return;
    const ctx = audioCtxRef.current;
    if (sourceRef.current && ctx) {
      pauseTimeRef.current +=
        (ctx.currentTime - audioStartRef.current) * oldSpeed;
      sourceRef.current.playbackRate.value = newSpeed;
      audioStartRef.current = ctx.currentTime;
    } else if (wallStartRef.current) {
      pauseTimeRef.current +=
        ((performance.now() - wallStartRef.current) / 1000) * oldSpeed;
      wallStartRef.current = performance.now();
    }
  }, [config.PLAYBACK.PLAYBACK_SPEED, isPlayingRef]);

  // Decode BGM whenever the audio source changes.
  useEffect(() => {
    if (!audioUrl) {
      bgmBufferRef.current = null;
      setBgmReady(false);
      return;
    }
    let cancelled = false;
    setBgmReady(false);
    setLoadingMessage("Loading BGM…");
    const load = async () => {
      try {
        const ctx = audioCtxRef.current ?? new AudioContext();
        audioCtxRef.current = ctx;
        const response = await fetch(audioUrl);
        const data = await response.arrayBuffer();
        const buffer = await ctx.decodeAudioData(data);
        if (cancelled) return;
        bgmBufferRef.current = buffer;
        setBgmReady(true);
      } catch {
        if (!cancelled) {
          // Keep the controls usable even if the BGM can't be fetched/decoded.
          bgmBufferRef.current = null;
          setBgmReady(true);
        }
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [audioUrl]);

  const stopSource = useCallback(() => {
    if (sourceRef.current) {
      sourceRef.current.onended = null;
      sourceRef.current.stop();
      sourceRef.current.disconnect();
      sourceRef.current = null;
    }
  }, []);

  const startSource = useCallback(
    (time: number) => {
      const ctx = audioCtxRef.current;
      const buffer = bgmBufferRef.current;
      wallStartRef.current = performance.now();
      if (!ctx || !buffer) return;
      stopSource();
      const source = ctx.createBufferSource();
      if (!bgmGainRef.current || bgmGainRef.current.context !== ctx) {
        const gain = ctx.createGain();
        gain.connect(ctx.destination);
        bgmGainRef.current = gain;
      }
      const bgmGain = bgmGainRef.current;
      bgmGain.gain.value = configRef.current.AUDIO.ENABLE_MUSIC
        ? configRef.current.AUDIO.MUSIC_VOLUME
        : 0;
      source.buffer = buffer;
      source.playbackRate.value = configRef.current.PLAYBACK.PLAYBACK_SPEED;
      source.connect(bgmGain);
      source.start(0, Math.max(0, Math.min(time, buffer.duration - 0.001)));
      source.onended = () => {
        if (isPlayingRef.current) {
          setIsPlaying(false);
          pauseTimeRef.current = songDurationRef.current;
          invalidateRef.current = true;
        }
      };
      sourceRef.current = source;
      audioStartRef.current = ctx.currentTime;
      wallStartRef.current = performance.now();
    },
    [isPlayingRef, setIsPlaying, stopSource],
  );

  // Elapsed playback time, independent of the container's playing ref (used
  // when restarting the source once the BGM buffer arrives).
  const engineNow = useCallback(() => {
    const ctx = audioCtxRef.current;
    const rate = configRef.current.PLAYBACK.PLAYBACK_SPEED;
    if (sourceRef.current && ctx) {
      return (
        pauseTimeRef.current + (ctx.currentTime - audioStartRef.current) * rate
      );
    }
    if (wallStartRef.current) {
      return (
        pauseTimeRef.current +
        ((performance.now() - wallStartRef.current) / 1000) * rate
      );
    }
    return pauseTimeRef.current;
  }, []);

  const currentTime = useCallback(() => {
    if (!isPlayingRef.current) return pauseTimeRef.current;
    return engineNow();
  }, [isPlayingRef, engineNow]);

  // React to external play/pause state, and to the BGM finishing decode (so
  // playback that started before the buffer was ready gets its audio).
  useEffect(() => {
    const wasPlaying = prevPlayingRef.current;
    prevPlayingRef.current = isPlaying;
    const rate = configRef.current.PLAYBACK.PLAYBACK_SPEED;
    if (isPlaying) {
      void audioCtxRef.current?.resume();
      const dur = songDurationRef.current;
      const atEnd = pauseTimeRef.current >= dur && dur > 0;
      const restart = configRef.current.PLAYBACK.SKIP_FILLER
        ? Math.min(fillerSec, dur)
        : 0;
      const start = atEnd
        ? restart
        : wasPlaying
          ? engineNow()
          : pauseTimeRef.current;
      pauseTimeRef.current = start;
      startSource(start);
      const playback = configRef.current.PLAYBACK;
      soundsRef.current?.seek(
        sfxTimeAt(
          start,
          fillerSec,
          playback.AUDIO_OFFSET_SEC,
          playback.SFX_OFFSET_SEC,
        ),
      );
    } else if (wasPlaying) {
      const ctx = audioCtxRef.current;
      if (sourceRef.current && ctx) {
        pauseTimeRef.current +=
          (ctx.currentTime - audioStartRef.current) * rate;
      } else {
        pauseTimeRef.current +=
          ((performance.now() - wallStartRef.current) / 1000) * rate;
      }
      stopSource();
      soundsRef.current?.stopAll();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPlaying, bgmReady]);

  // Jump to (or back from) the filler boundary when the toggle changes.
  useEffect(() => {
    if (!chartLoaded) return;
    const start = config.PLAYBACK.SKIP_FILLER
      ? Math.min(fillerSec, songDurationRef.current)
      : 0;
    pauseTimeRef.current = start;
    setEngineTime(start);
    comboCursorRef.current = 0;
    invalidateRef.current = true;
    const playback = configRef.current.PLAYBACK;
    soundsRef.current?.seek(
      sfxTimeAt(
        start,
        fillerSec,
        playback.AUDIO_OFFSET_SEC,
        playback.SFX_OFFSET_SEC,
      ),
    );
    if (isPlayingRef.current) startSource(start);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config.PLAYBACK.SKIP_FILLER]);

  const toggle = () => {
    if (!audioCtxRef.current) audioCtxRef.current = new AudioContext();
    void audioCtxRef.current.resume();
    if (!isPlaying && pauseTimeRef.current >= songDurationRef.current) {
      const restart = configRef.current.PLAYBACK.SKIP_FILLER
        ? Math.min(fillerSec, songDurationRef.current)
        : 0;
      pauseTimeRef.current = restart;
      setEngineTime(restart);
      comboCursorRef.current = 0;
      invalidateRef.current = true;
    }
    setIsPlaying(!isPlaying);
  };

  const handleSeek = (event: React.ChangeEvent<HTMLInputElement>) => {
    const time = parseFloat(event.target.value);
    pauseTimeRef.current = time;
    engineTimeRef.current = time;
    if (timeTextRef.current) {
      timeTextRef.current.textContent = `${formatTime(time)}/${formatTime(
        songDurationRef.current,
      )}`;
    }
    comboCursorRef.current = 0;
    invalidateRef.current = true;
    const playback = configRef.current.PLAYBACK;
    soundsRef.current?.seek(
      sfxTimeAt(
        time,
        fillerSec,
        playback.AUDIO_OFFSET_SEC,
        playback.SFX_OFFSET_SEC,
      ),
    );
    if (isPlaying) startSource(time);
  };

  // Render loop.
  // Render loop.
  useEffect(() => {
    if (!ready) return;
    let raf = 0;
    const loop = () => {
      const player = playerRef.current;
      if (player) {
        const playing = isPlayingRef.current;
        const time = currentTime();
        const playback = configRef.current.PLAYBACK;
        const chartTime = chartTimeAt(
          time,
          fillerSec,
          playback.AUDIO_OFFSET_SEC,
        );

        // The scene is a pure function of chartTime, so a frozen timeline with
        // no pending invalidation re-produces the frame already on screen.
        const dirty =
          invalidateRef.current ||
          playing ||
          chartTime !== lastRenderedRef.current;

        if (dirty) {
          invalidateRef.current = false;
          lastRenderedRef.current = chartTime;
          try {
            player.render(chartTime);
            if (loadErrorRef.current) {
              loadErrorRef.current = null;
              setLoadError(null);
            }
          } catch (error) {
            const message = errorMessage(error);
            if (message !== loadErrorRef.current) {
              loadErrorRef.current = message;
              setLoadError(message);
            }
          }
        }

        // Cursor walk instead of a binary search: monotonic during playback,
        // and the fallback re-seeds it after a scrub.
        const times = comboTimesRef.current;
        let cursor = comboCursorRef.current;
        if (
          cursor > times.length ||
          (cursor > 0 && times[cursor - 1] > chartTime) ||
          (cursor < times.length && times[cursor] <= chartTime - 0.25)
        ) {
          cursor = countUpTo(times, chartTime);
        } else {
          while (cursor < times.length && times[cursor] <= chartTime) cursor++;
        }
        comboCursorRef.current = cursor;
        if (cursor !== comboRef.current) {
          comboRef.current = cursor;
        }

        if (playing) {
          soundsRef.current?.update(
            sfxTimeAt(
              time,
              fillerSec,
              playback.AUDIO_OFFSET_SEC,
              playback.SFX_OFFSET_SEC,
            ),
            playback.PLAYBACK_SPEED,
          );
        }

        const now = performance.now();
        if (playing && now - lastUiRef.current > 200) {
          lastUiRef.current = now;
          setEngineTime(time);
        }

        if (import.meta.env.DEV) {
          if (!playing) {
            // Sample only while playing; paused frames would skew avg/min.
            // The last readout stays on screen so you can read it after pausing.
            fpsLastRef.current = 0;
            framesRef.current = 0;
            fpsTotalStartRef.current = 0;
            fpsTotalFramesRef.current = 0;
            fpsMinRef.current = Infinity;
          } else {
            if (fpsLastRef.current === 0) {
              fpsLastRef.current = now;
              fpsTotalStartRef.current = now;
            }
            framesRef.current += 1;
            fpsTotalFramesRef.current += 1;
            const elapsed = now - fpsLastRef.current;
            if (elapsed >= 500) {
              const fps = (framesRef.current * 1000) / elapsed;
              fpsMinRef.current = Math.min(fpsMinRef.current, fps);
              const avg =
                (fpsTotalFramesRef.current * 1000) /
                (now - fpsTotalStartRef.current);
              if (fpsTextRef.current) {
                fpsTextRef.current.textContent = `${Math.round(fps)} FPS\nmin ${Math.round(fpsMinRef.current)} · avg ${Math.round(avg)}`;
              }
              framesRef.current = 0;
              fpsLastRef.current = now;
            }
          }
        }
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [ready, fillerSec, isPlayingRef, currentTime, setEngineTime]);

  // Resize handling.
  useEffect(() => {
    const wrapper = wrapperRef.current;
    if (!wrapper) return;
    let pending = 0;
    let lastW = 0;
    let lastH = 0;
    let lastDpr = 0;

    const apply = () => {
      pending = 0;
      const rect = wrapper.getBoundingClientRect();
      const w = Math.round(rect.width) || 1;
      const h = Math.round(rect.height) || 1;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      // Reallocating the framebuffers is expensive; fullscreen transitions
      // fire a burst of observer callbacks with identical dimensions.
      if (w === lastW && h === lastH && dpr === lastDpr) return;
      lastW = w;
      lastH = h;
      lastDpr = dpr;
      playerRef.current?.resize(w, h, dpr);
      invalidateRef.current = true;
    };

    const observer = new ResizeObserver(() => {
      if (pending) return;
      pending = requestAnimationFrame(apply);
    });
    observer.observe(wrapper);
    return () => {
      if (pending) cancelAnimationFrame(pending);
      observer.disconnect();
    };
  }, []);

  useEffect(() => {
    const onChange = () => setIsFullscreen(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  const toggleFullscreen = () => {
    const el = wrapperRef.current;
    if (!el) return;
    if (document.fullscreenElement) void document.exitFullscreen();
    else void el.requestFullscreen();
  };

  // Everything (engine, assets, sounds, BGM, chart) must be ready before the
  // play/seek controls are usable.
  const controlsEnabled =
    ready && soundsReady && (!audioUrl || bgmReady) && chartLoaded;
  const loading = !controlsEnabled;

  return (
    <div className="flex flex-col w-full max-w-5xl gap-3">
      <div className="flex items-center gap-1.5 sm:gap-3 rounded-lg px-2 sm:px-3 py-2 bg-gray-600/40">
        <button
          onClick={toggle}
          disabled={!controlsEnabled}
          className="flex items-center justify-center w-7 h-7 bg-[#53eafd] text-gray-800 rounded-[50%] cursor-pointer shrink-0 disabled:opacity-40 disabled:cursor-not-allowed"
        >
          {isPlaying ? (
            <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
              <path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z" />
            </svg>
          ) : (
            <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
              <path d="M8 5v14l11-7z" />
            </svg>
          )}
        </button>
        <input
          ref={seekInputRef}
          type="range"
          min={0}
          max={songDuration || 0}
          step={0.01}
          defaultValue={0}
          onChange={handleSeek}
          disabled={!controlsEnabled}
          className="grow min-w-0 cursor-pointer h-4 bg-cyan-300 text-cyan-300 disabled:opacity-40 disabled:cursor-not-allowed"
        />
        <div
          ref={timeTextRef}
          className="font-mono text-xs sm:text-sm text-gray-100 min-w-[56px] sm:min-w-[72px] text-right whitespace-nowrap"
        >
          0:00/0:00
        </div>
        <button
          onClick={toggleFullscreen}
          disabled={!controlsEnabled}
          title="Fullscreen"
          aria-label="Toggle fullscreen"
          className="shrink-0 bg-[#53eafd] px-1.5 py-1.5 sm:px-2 sm:py-2 rounded-lg text-[#1e2939] cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
        >
          {isFullscreen ? (
            <svg
              xmlns="http://www.w3.org/2000/svg"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="size-4"
            >
              <polyline points="8 3 3 3 3 8" />
              <polyline points="16 21 21 21 21 16" />
              <line x1="3" y1="3" x2="10" y2="10" />
              <line x1="21" y1="21" x2="14" y2="14" />
            </svg>
          ) : (
            <svg
              xmlns="http://www.w3.org/2000/svg"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="size-4"
            >
              <polyline points="15 3 21 3 21 9" />
              <polyline points="9 21 3 21 3 15" />
              <line x1="21" y1="3" x2="14" y2="10" />
              <line x1="3" y1="21" x2="10" y2="14" />
            </svg>
          )}
        </button>
      </div>
      <div
        ref={wrapperRef}
        className={`relative overflow-hidden bg-[#080a10] ${
          isFullscreen
            ? "w-screen h-screen rounded-none"
            : "w-full aspect-video rounded-lg"
        }`}
      >
        <canvas
          ref={canvasRef}
          className={`w-full h-full block ${loading ? "invisible" : ""}`}
        />
        {!loading && ready && <ComboBridge comboRef={comboRef} />}
        {loading && !loadError && (
          <div className="absolute inset-0 z-30 flex items-center justify-center bg-[#080a10] text-cyan-300 text-sm text-center px-6">
            {loadingMessage}
          </div>
        )}
        {loadError && (
          <div className="absolute inset-0 flex items-center justify-center text-red-400 text-sm px-6 text-center">
            {loadError}
          </div>
        )}
        {import.meta.env.DEV && (
          <div
            ref={fpsTextRef}
            className="pointer-events-none absolute right-2 top-2 z-50 whitespace-pre rounded bg-black/60 px-2 py-1 text-right font-mono text-xs text-green-400"
          >
            0 FPS
          </div>
        )}
      </div>

      {!isFullscreen && (
        <p className="text-xs text-gray-400">
          Chart rendering ported and adapted from{" "}
          <a
            href="https://github.com/crash5band/MikuMikuWorld"
            target="_blank"
            rel="noreferrer"
            className="underline hover:text-cyan-400"
          >
            MikuMikuWorld
          </a>{" "}
          (MIT).
        </p>
      )}
    </div>
  );
}
