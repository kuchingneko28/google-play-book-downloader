/** Shared Google Play Books endpoints and request defaults. */

export const PLAY_BOOKS_ORIGIN = 'https://play.google.com';

export const DEFAULT_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';

/**
 * Page images are requested with these Accept headers in order. WebP is never
 * accepted because pdf-lib cannot embed it directly.
 */
export const PAGE_ACCEPT_HEADERS = [
  'image/png,image/jpeg,image/*;q=0.8',
  'image/png,image/jpeg;q=0.9,*/*;q=0.1',
  'image/png',
];

/** Google Books private library API used by the web shelf. */
export const LIBRARY_API_HOST = (
  process.env.PLAYBOOK_LIBRARY_API_HOST || 'https://playbooks-pa.clients6.google.com'
)
  .replace(/^http:\/\//, 'https://')
  .replace(/\/+$/, '');

export const LIBRARY_API_KEY =
  process.env.PLAYBOOK_LIBRARY_API_KEY || 'AIzaSyCWq1--9JnN9QM7k57Rc_qmt9c0OVy0rME';

export const LIBRARY_SYNC_PATH = '/$rpc/google.internal.play.books.library.v1.LibraryService/SyncUserLibrary';

export const LIBRARY_OVERVIEW_PATH =
  '/$rpc/google.internal.play.books.library.v1.LibraryService/GetVolumeOverviews';
