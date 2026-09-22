// Minimal helper used by MmwCanvas's transport bar.
export const formatTime = (timeInSeconds: number): string => {
  const m = Math.floor(timeInSeconds / 60);
  const s = Math.floor(timeInSeconds % 60);
  return `${m}:${s.toString().padStart(2, "0")}`;
};
