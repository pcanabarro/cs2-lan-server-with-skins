/**
 * Public IPv4 of this PC, for the join card in internet mode. Plain-text "what is my IP" services,
 * tried in order. The request carries nothing but the IP itself (no headers with user data).
 */
export const PUBLIC_IP_SOURCES = ['https://api.ipify.org', 'https://checkip.amazonaws.com', 'https://ipv4.icanhazip.com'];

const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

export function isIpv4(value: string): boolean {
  const m = IPV4.exec(value);
  return m !== null && m.slice(1).every((n) => Number(n) <= 255);
}

/** Loopback, RFC 1918, link-local and CGNAT (100.64/10, also Tailscale): addresses that are not on the internet. */
export function isPrivateIpv4(value: string): boolean {
  const ip = value.replace(/^::ffff:/, '');
  if (!isIpv4(ip)) return false;
  const [a, b] = ip.split('.').map(Number);
  return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
    || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127);
}

type FetchFn = (url: string, init?: { signal?: AbortSignal }) => Promise<{ ok: boolean; text(): Promise<string> }>;

export async function fetchPublicIp(fetchFn: FetchFn = fetch, sources = PUBLIC_IP_SOURCES, timeoutMs = 3000): Promise<string | null> {
  for (const url of sources) {
    try {
      const res = await fetchFn(url, { signal: AbortSignal.timeout(timeoutMs) });
      if (!res.ok) continue;
      const ip = (await res.text()).trim();
      if (isIpv4(ip) && !isPrivateIpv4(ip)) return ip;
    } catch {
      // Next source.
    }
  }
  return null;
}

/**
 * Cached lookup: every friend's page polls /api/server every 5 s. A found IP is kept for 10 min
 * (home IPs rarely change during a match); a failure is retried after 1 min.
 */
export function createPublicIpProvider(fetchFn: FetchFn = fetch, okTtlMs = 10 * 60_000, failTtlMs = 60_000) {
  let cache: { at: number; ttl: number; value: Promise<string | null> } | null = null;
  return (): Promise<string | null> => {
    if (cache && Date.now() - cache.at < cache.ttl) return cache.value;
    const entry = { at: Date.now(), ttl: okTtlMs, value: fetchPublicIp(fetchFn) };
    entry.value.then((ip) => { if (!ip) entry.ttl = failTtlMs; }, () => { entry.ttl = failTtlMs; });
    cache = entry;
    return entry.value;
  };
}
