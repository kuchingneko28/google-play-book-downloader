/** Small formatting helpers shared by the UI and diagnostics. */

/** `someone@gmail.com` -> `s***@gmail.com`. */
export function maskEmail(email: string | undefined | null): string {
  if (!email) return 'unknown';
  const at = email.indexOf('@');
  if (at < 0) return email.length > 2 ? `${email[0]}***` : '***';
  const local = email.slice(0, at);
  const domain = email.slice(at + 1);
  return `${local.length > 0 ? local[0] : ''}***@${domain}`;
}

/** `90500` -> `1m 30s`. */
export function formatDuration(ms: number): string {
  if (ms < 1000) return '<1s';

  const totalSeconds = Math.round(ms / 1000);
  if (totalSeconds < 60) return `${totalSeconds}s`;

  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return seconds === 0 ? `${minutes}m` : `${minutes}m ${seconds}s`;
}
