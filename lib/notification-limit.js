import { createHmac } from 'node:crypto';
import { isIP, SocketAddress } from 'node:net';

// Shared across booking and order routes, including separate serverless instances.
// Fixed windows start on the first accepted request. Check every budget before
// charging any of them so repeated denied requests do not consume shared capacity.
export const consumeScript = `
for i, key in ipairs(KEYS) do
  local count = redis.call('GET', key)
  if count then
    local ttl = redis.call('PTTL', key)
    if ttl < 0 or ttl > tonumber(ARGV[i * 2]) * 1000 or not string.match(count, '^[1-9][0-9]*$') then
      return redis.error_reply('invalid budget')
    end
    if tonumber(count) >= tonumber(ARGV[i * 2 - 1]) then
      return math.max(1, math.ceil(ttl / 1000))
    end
  end
end
for i, key in ipairs(KEYS) do
  local count = redis.call('INCR', key)
  if count == 1 then redis.call('EXPIRE', key, ARGV[i * 2]) end
end
return 0
`;

export function networkKey(req) {
  // Vercel supplies its own ingress IP; direct local servers use the socket.
  // Never trust arbitrary forwarding chains or request bodies for identity.
  const ip = process.env.VERCEL === '1'
    ? req.headers?.['x-vercel-forwarded-for'] : req.socket?.remoteAddress;
  if (typeof ip !== 'string' || ip.includes('%') || !isIP(ip)) throw new Error('invalid network');
  if (isIP(ip) === 4) return ip;
  const canonical = new SocketAddress({ address: ip, family: 'ipv6' }).address;
  if (canonical.startsWith('::ffff:')) return canonical.slice(7);
  const [left, right] = canonical.split('::');
  const head = left ? left.split(':') : [];
  const tail = right ? right.split(':') : [];
  const words = right === undefined ? head : [...head, ...Array(8-head.length-tail.length).fill('0'), ...tail];
  return words.slice(0, 4).join(':') + '::/64';
}

export async function notificationBudget(req) {
  try {
    const { UPSTASH_REDIS_REST_URL: url, UPSTASH_REDIS_REST_TOKEN: token,
      MORROW_RATE_LIMIT_SECRET: secret, MORROW_NOTIFICATION_SCOPE: scope } = process.env;
    const endpoint = new URL(url);
    if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password ||
        endpoint.pathname !== '/' || endpoint.search || endpoint.hash ||
        !token || !secret || secret.length < 32 || !/^[a-z0-9-]{1,48}$/.test(scope || '')) {
      throw new Error('invalid configuration');
    }
    // No raw IPs, telephone numbers, form content, or provider credentials in keys.
    const prefix = 'morrow:notification:v1:' + scope + ':';
    const digest = createHmac('sha256', secret).update(prefix).update(networkKey(req)).digest('hex');
    const response = await fetch(endpoint.href, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(1500),
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify(['EVAL', consumeScript, 3, prefix+'hour', prefix+'day',
        prefix+'network:'+digest, 60, 3600, 150, 86400, 6, 600]),
    });
    if (!response.ok) throw new Error('unavailable');
    const data = await response.json();
    if (!data || ('error' in data) || !Number.isInteger(data.result) || data.result < 0 || data.result > 86400) {
      throw new Error('invalid result');
    }
    return data.result ? { status: 429, retry: data.result } : { status: 200 };
  } catch {
    // Refuse outbound notification attempts rather than falling back to unmetered calls.
    return { status: 503, retry: 5 };
  }
}

