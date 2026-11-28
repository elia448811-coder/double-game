import { isIP } from 'node:net';

export function networkFor(req) {
  const address = process.env.VERCEL === '1' ? req.headers['x-vercel-forwarded-for'] : req.socket?.remoteAddress;
  if (typeof address !== 'string' || !isIP(address)) throw new Error('not_configured');
  if (isIP(address) === 4) return address;
  const [left, right = ''] = new URL('http://[' + address + ']').hostname.slice(1, -1).split('::');
  const a = left ? left.split(':') : [], b = right ? right.split(':') : [];
  const parts = [...a, ...Array(8 - a.length - b.length).fill('0'), ...b];
  if (parts.slice(0, 5).every((part) => part === '0') && parts[5] === 'ffff') {
    const hi = parseInt(parts[6], 16), lo = parseInt(parts[7], 16);
    return [hi >> 8, hi & 255, lo >> 8, lo & 255].join('.');
  }
  return parts.slice(0, 4).join(':') + '::/64';
}
