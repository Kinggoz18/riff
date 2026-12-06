/**
 * The address a request came from, for rate limits and the sign-in log. The server sits behind a proxy that sets
 * `X-Real-IP` from the visitor's real address and overwrites any value the visitor sent; a request without it (the app
 * on this computer, tests) counts as one local visitor. Never use it to decide who someone is.
 */
export function clientIp(headers: { get(name: string): string | null }): string {
  const real = headers.get("x-real-ip")?.trim();
  if (real) return real.slice(0, 64);
  const forwarded = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded ? forwarded.slice(0, 64) : "local";
}
