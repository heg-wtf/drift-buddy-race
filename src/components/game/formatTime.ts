/**
 * Formats a lap or race duration as `m:ss.mmm`.
 *
 * Seconds and milliseconds are zero-padded so times line up in the results table
 * and leaderboard. Non-finite input (no completed lap yet — `Math.min` of an
 * empty array is Infinity) renders as a placeholder rather than "NaN:aN.aNN".
 */
export const formatTime = (seconds: number): string => {
  if (!Number.isFinite(seconds) || seconds < 0) return "--:--.---";

  const minutes = Math.floor(seconds / 60);
  const wholeSeconds = Math.floor(seconds % 60);
  const milliseconds = Math.floor((seconds % 1) * 1000);

  return `${minutes}:${wholeSeconds.toString().padStart(2, "0")}.${milliseconds
    .toString()
    .padStart(3, "0")}`;
};
