/** The only current public page, derived from deployment configuration, never request headers. */
export function publicHomeUrl(configured = process.env.NEXT_PUBLIC_APP_URL): string | undefined {
  // Accept an origin with an optional trailing slash, not a path, query, fragments or credentials.
  if (!configured || !/^https?:\/\/[^/?#\\\s]+\/?$/iu.test(configured)) return undefined;
  try {
    const url = new URL(configured);
    if (url.username || url.password || !["http:", "https:"].includes(url.protocol)) return undefined;
    return url.origin + "/";
  } catch {
    return undefined;
  }
}
