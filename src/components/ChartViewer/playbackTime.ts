// Transport time (audio-file seconds) → chart time. AUDIO_OFFSET_SEC slides
// the chart relative to the music; a positive value advances notes.
export const chartTimeAt = (
  transportSec: number,
  fillerSec: number,
  audioOffsetSec: number,
): number => transportSec - fillerSec + audioOffsetSec;

// Hit sounds follow the chart clock plus their own SFX offset, so the two can
// be nudged independently.
export const sfxTimeAt = (
  transportSec: number,
  fillerSec: number,
  audioOffsetSec: number,
  sfxOffsetSec: number,
): number =>
  chartTimeAt(transportSec, fillerSec, audioOffsetSec) + sfxOffsetSec;
