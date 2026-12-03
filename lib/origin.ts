function parseUrl(value: string | null | undefined) {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}

function isLoopback(hostname: string) {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]";
}

export function configuredOrigin(appUrl: string | undefined) {
  return parseUrl(appUrl)?.origin;
}

export function trustedRequestOrigin(request: Request, appUrl?: string) {
  const header = request.headers.get("origin");
  const origin = parseUrl(header);
  if (!origin || header !== origin.origin) return null;

  const publicOrigin = configuredOrigin(appUrl);
  if (origin.origin === publicOrigin) return origin.origin;

  const requestUrl = new URL(request.url);
  if (!publicOrigin && origin.origin === requestUrl.origin) return origin.origin;

  // Next may normalize the loopback hostname when constructing Request.url.
  const destination = request.headers.get("host") ?? requestUrl.host;
  if (isLoopback(origin.hostname) && isLoopback(requestUrl.hostname) &&
    origin.host === destination && origin.protocol === requestUrl.protocol && origin.port === requestUrl.port) {
    return origin.origin;
  }

  return null;
}
