const GOOGLE_HOSTS = ['.google.com', '.googleusercontent.com', '.gstatic.com', '.googleapis.com'];

export function isGoogleHost(url: string): boolean {
  try {
    const host = new URL(url).hostname;
    return host === 'google.com' || GOOGLE_HOSTS.some((suffix) => host.endsWith(suffix));
  } catch {
    return false;
  }
}

export function isSecureGoogleHost(url: string): boolean {
  try {
    return new URL(url).protocol === 'https:' && isGoogleHost(url);
  } catch {
    return false;
  }
}

export function isAdobeHost(url: string): boolean {
  try {
    const host = new URL(url).hostname;
    return host === 'adobe.com' || host.endsWith('.adobe.com');
  } catch {
    return false;
  }
}

/** Keep signed query parameters out of logs and error messages. */
export function displayUrl(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return url;
  }
}
