/**
 * Outbound fetches for radio streams and logos. Directory entries are user-submitted, so every hop
 * is checked: http(s) only, and never an address inside the home network.
 */
import dns from 'dns';
import http from 'http';
import https from 'https';
import net from 'net';

const blocked = new net.BlockList();
for (const [addr, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) {
  blocked.addSubnet(addr, bits, 'ipv4');
}

/** Only global unicast IPv6 is allowed, minus ranges that can wrap an IPv4 address. */
export function isPublicAddress(address: string): boolean {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
  const ip = mapped ? mapped[1] : address;
  if (net.isIPv4(ip)) return !blocked.check(ip, 'ipv4');
  if (!net.isIPv6(ip)) return false;
  const lower = ip.toLowerCase();
  return /^[23]/.test(lower) && lower.split(':')[0].length === 4 && !/^(2002:|2001:0?:|2001:db8:)/.test(lower);
}

// Checked at connect time, so a name cannot pass the check and then resolve to something else.
const publicLookup: net.LookupFunction = (hostname, options, callback) => {
  dns.lookup(hostname, {...options, all: true}, (err, found) => {
    if (err) return callback(err, '', 0);
    const ok = (found as dns.LookupAddress[]).filter((a) => isPublicAddress(a.address));
    if (ok.length === 0) return callback(new Error('Address not allowed'), '', 0);
    if (options.all) return callback(null, ok as unknown as string, 0);
    callback(null, ok[0].address, ok[0].family);
  });
};

/** Test hook: lets automated tests use a station server on this machine. */
const allowLocal = () => process.env.RADIO_ALLOW_LOCAL === 'true' && process.env.NODE_ENV !== 'production';

export function openPublicUrl(
  target: string,
  headers: Record<string, string>,
  timeoutMs: number,
  signal: AbortSignal,
  redirectsLeft = 5
): Promise<http.IncomingMessage> {
  return new Promise((resolve, reject) => {
    let url: URL;
    try {
      url = new URL(target);
    } catch {
      return reject(new Error('Invalid address'));
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      return reject(new Error('Unsupported address'));
    }
    // A literal IP skips DNS, so it is checked here
    const literal = url.hostname.replace(/^\[|\]$/g, '');
    if (net.isIP(literal) && !isPublicAddress(literal) && !allowLocal()) {
      return reject(new Error('Address not allowed'));
    }
    const req = (url.protocol === 'https:' ? https : http).get(
      url,
      {
        headers: {'User-Agent': 'Mozilla/5.0 (compatible; xlabplayer/2)', Accept: '*/*', ...headers},
        signal,
        agent: false,
        ...(allowLocal() ? {} : {lookup: publicLookup}),
      },
      (res) => {
        clearTimeout(timer);
        const status = res.statusCode ?? 0;
        if (status >= 300 && status < 400 && res.headers.location) {
          res.destroy();
          if (redirectsLeft <= 0) return reject(new Error('Too many redirects'));
          let next: string;
          try {
            next = new URL(res.headers.location, url).href;
          } catch {
            return reject(new Error('Invalid redirect'));
          }
          openPublicUrl(next, headers, timeoutMs, signal, redirectsLeft - 1).then(resolve, reject);
          return;
        }
        if (status < 200 || status >= 300) {
          res.destroy();
          return reject(new Error(`Station answered ${status}`));
        }
        resolve(res);
      }
    );
    const timer = setTimeout(() => req.destroy(new Error('Station did not answer')), timeoutMs);
    req.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

export async function readLimited(res: http.IncomingMessage, maxBytes: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  const timer = setTimeout(() => res.destroy(new Error('Timed out')), 10_000);
  try {
    for await (const chunk of res) {
      size += (chunk as Buffer).length;
      if (size > maxBytes) {
        res.destroy();
        throw new Error('Response too large');
      }
      chunks.push(chunk as Buffer);
    }
  } finally {
    clearTimeout(timer);
  }
  return Buffer.concat(chunks);
}

/** Type to send to the browser, 'playlist' for a pointer file, or null when it is not audio. */
export function classifyStreamType(raw: string | undefined): string | 'playlist' | null {
  const type = (raw || '').split(';')[0].trim().toLowerCase();
  if (/mpegurl|scpls|x-pls|pls\+xml/.test(type)) return 'playlist';
  if (type === 'audio/aacp' || type === 'audio/x-aac') return 'audio/aac';
  if (type === '' || type === 'application/octet-stream' || type === 'audio/mp3') return 'audio/mpeg';
  if (type === 'application/ogg') return 'audio/ogg';
  return type.startsWith('audio/') ? type : null;
}

/** First stream address in an .m3u or .pls file. HLS playlists are refused. */
export function firstPlaylistUrl(body: string): string | null {
  if (/#EXT-X-/i.test(body)) return null;
  return /(?:^|=)\s*(https?:\/\/\S+)/im.exec(body)?.[1] ?? null;
}

export async function openStationStream(
  url: string,
  signal: AbortSignal
): Promise<{res: http.IncomingMessage; type: string; metaInterval: number}> {
  let target = url;
  for (let hop = 0; hop < 3; hop += 1) {
    const res = await openPublicUrl(target, {'Icy-MetaData': '1'}, 10_000, signal);
    const type = classifyStreamType(res.headers['content-type']);
    if (type && type !== 'playlist') {
      const interval = Number(res.headers['icy-metaint']);
      return {res, type, metaInterval: Number.isInteger(interval) && interval > 0 ? interval : 0};
    }
    if (type === null) {
      res.destroy();
      throw new Error('Not an audio stream');
    }
    const next = firstPlaylistUrl((await readLimited(res, 64 * 1024)).toString('utf8'));
    if (!next) throw new Error('Unsupported stream format');
    target = next;
  }
  throw new Error('Too many playlist hops');
}
