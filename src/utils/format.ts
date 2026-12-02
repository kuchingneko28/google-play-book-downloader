/** Small formatting helpers shared by the UI and diagnostics. */

/** `90500` -> `1m 30s`. */
export function formatDuration(ms: number): string {
  if (ms < 1000) return '<1s';

  const totalSeconds = Math.round(ms / 1000);
  if (totalSeconds < 60) return `${totalSeconds}s`;

  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return seconds === 0 ? `${minutes}m` : `${minutes}m ${seconds}s`;
}
