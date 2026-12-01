/** Accepts a raw book ID or a full Play Books URL and returns the volume ID. */
export function parseBookId(input: string): string {
  const value = input.trim();
  if (!value) return '';

  if (!value.includes('id=')) return value;

  try {
    const url = new URL(value);
    return url.searchParams.get('id')?.trim() || value;
  } catch {
    const match = value.match(/[?&]id=([^&#]+)/);
    return match ? decodeURIComponent(match[1]).trim() : value;
  }
}
